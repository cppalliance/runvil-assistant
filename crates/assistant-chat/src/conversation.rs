//! Keep only completed exchanges. Dropping a request discards its pending prompt.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::{Activity, Question, activity};
use assistant_plugins::Shell;
use runvil_client::Model;
use runvil_keys::KeyStore;
use runvil_types::{InferenceStopReason, Message, StreamDelta};
use tokio::sync::mpsc;

/// Saved role names and model selectors. Reading the settings does not
/// contact providers or load their API keys. Empty settings leave manual
/// selection available.
pub async fn saved_models() -> BTreeMap<String, String> {
    tokio::task::spawn_blocking(|| KeyStore::open_default().roles())
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default()
}

/// History for one chat in the current desktop session.
#[derive(Default)]
pub struct Conversation {
    history: Vec<Message>,
}

/// The final visible response, which supersedes any streaming preview.
#[derive(Debug)]
pub struct Answer {
    /// Displayable text only.
    pub text: String,
    /// Whether the provider stopped before reaching a normal end.
    pub partial: bool,
    /// Total tokens reported by the last inference, including the prompt.
    pub tokens: Option<u32>,
    /// Effective context window in tokens, if known for this deployment.
    pub window: Option<u32>,
}

impl Conversation {
    /// Ask a configured Runvil model, with the preceding successful exchanges.
    /// The receiver presents updates and authorizes each call. Dropping this future
    /// cancels the local request but cannot undo provider usage.
    ///
    /// # Errors
    /// Returns a user-facing diagnosis on invalid input, missing configuration,
    /// timeout or provider failure. The conversation is unchanged on error.
    pub async fn ask(
        &mut self,
        selector: String,
        question: Question,
        progress: mpsc::Sender<Activity>,
    ) -> Result<Answer, &'static str> {
        let (message, snapshot) = question.prepare()?;
        if selector.trim().is_empty() {
            return Err("Choose a model first.");
        }
        let model = tokio::task::spawn_blocking(move || {
            let store = KeyStore::open_default();
            let endpoints = store
                .resolve()
                .map_err(|_| "Could not read Runvil settings.")?;
            Model::resolve(&endpoints.endpoints, selector.trim())
                .map_err(|_| "Check the model name and provider credentials in Runvil.")
        })
        .await
        .map_err(|_| "Could not load Runvil settings.")??;

        let mut messages = self.history.clone();
        messages.push(message);
        let shell = Shell::open(snapshot.as_ref()).await?;
        let offers = [shell.offer().clone()];
        let mut step = 0;
        loop {
            let events = progress.clone();
            let saturated = AtomicBool::new(false);
            let request = model
                .infer(&messages)
                .tools(&offers)
                .on_event(Arc::new(move |event| {
                    // Stop sending previews on overflow. The authoritative response
                    // replaces them, and tool decisions always use a reliable send.
                    if let Some(StreamDelta::Text(text)) = event.into_delta()
                        && !text.is_empty()
                        && !saturated.load(Ordering::Relaxed)
                        && events.try_send(Activity::Preview(text)).is_err()
                    {
                        saturated.store(true, Ordering::Relaxed);
                    }
                }));
            let response = tokio::time::timeout(Duration::from_secs(300), request)
                .await
                .map_err(|_| "The model timed out. The provider may have processed the request.")?
                .map_err(
                    |_| "The model request failed. Check your connection and model settings.",
                )?;
            let calls = response.pending_calls();
            let mut replies = Vec::with_capacity(calls.len());
            for call in calls {
                if step == 12 {
                    return Err("Command limit reached. Try a smaller task.");
                }
                step += 1;
                replies.push(activity::review(&progress, &shell, call, step).await?);
            }
            let finished = replies.is_empty();
            messages.extend(
                response
                    .exchange(replies)
                    .map_err(|_| "The model returned an invalid tool request.")?,
            );
            if finished {
                let text = response.visible_text();
                if text.trim().is_empty() {
                    return Err("The model returned no visible answer.");
                }
                let partial = !matches!(response.stop_reason(), InferenceStopReason::Stop);
                self.history = messages;
                // Intermediate requests share the prompt. Summing them would
                // give cumulative usage instead of the size of this context.
                return Ok(Answer {
                    text,
                    partial,
                    tokens: response.usage().map(|usage| usage.total_tokens),
                    window: model.model_info().context.map(std::num::NonZeroU32::get),
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn invalid_turns_do_not_enter_history() {
        let mut chat = Conversation::default();
        for (model, text) in [(" ", "Hello"), ("openai/model", " ")] {
            assert!(
                chat.ask(
                    model.to_owned(),
                    Question::new(text.to_owned()),
                    mpsc::channel(1).0
                )
                .await
                .is_err()
            );
        }
        assert_eq!(chat.history.len(), 0);
    }
}
