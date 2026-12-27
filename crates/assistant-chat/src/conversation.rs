//! Keep returned answers, including partial text. Dropping an unfinished request discards its prompt.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::{Activity, ModelSettings, Question, activity};
use assistant_plugins::Tools;
use runvil_keys::KeyStore;
use runvil_types::{Error, ErrorCode, InferenceStopReason, Message, StreamDelta};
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
    /// Whether the provider stopped before reaching a normal end. The
    /// visible text is still included in the next request.
    pub partial: bool,
    /// Total tokens reported by the last inference, including the prompt.
    pub tokens: Option<u32>,
    /// Effective context window in tokens, if known for this deployment.
    pub window: Option<u32>,
}

const TIMEOUT: &str = "The model timed out. The provider may have processed the request.";

// Only fixed messages cross the socket. Runvil's diagnostic can include
// provider response bodies, URLs, or fragments of the original prompt.
fn request_failure(error: &Error) -> &'static str {
    if error.provider_rejection_status().is_some() {
        return "The provider denied access. Check your credentials and model access in Runvil.";
    }
    match error.code {
        ErrorCode::ContextOverflow | ErrorCode::ContextExhausted => {
            "This chat reached the model’s context limit. Shorten your request, choose a model with a larger context window or start a new chat."
        }
        ErrorCode::QuotaExhausted => {
            "You’ve reached the provider’s usage limit. Check your quota or choose another provider."
        }
        ErrorCode::RateLimited => "The provider is rate limiting requests. Try again later.",
        ErrorCode::Overloaded => "The provider is at capacity. Try again later or switch models.",
        ErrorCode::Refused => {
            "The provider declined this request. Revise your message before trying again."
        }
        ErrorCode::Timeout => TIMEOUT,
        ErrorCode::Transport => {
            "The connection to the provider failed. Check your connection before trying again."
        }
        ErrorCode::Rejected => {
            "The model request failed. Check your message, attachments and model settings."
        }
        _ => "The model request failed. Check your connection and model settings.",
    }
}

impl Conversation {
    /// Ask a configured Runvil model, with the preceding successful exchanges.
    /// Drain progress concurrently with this future. A full channel delays
    /// public updates, reviews and tool results. Send false to decline a call
    /// and continue. Dropping its decision sender aborts the turn.
    ///
    /// Every returned answer enters history, including a partial answer.
    /// Dropping this future cancels local work but cannot undo provider
    /// usage. Retrying starts a fresh turn with fresh tool approvals.
    ///
    /// # Errors
    /// Returns a user-facing diagnosis on invalid input, missing configuration,
    /// timeout or provider failure. The conversation is unchanged on error.
    pub async fn ask(
        &mut self,
        settings: ModelSettings,
        mut question: Question,
        progress: mpsc::Sender<Activity>,
    ) -> Result<Answer, &'static str> {
        let project = question.project.take();
        let (message, snapshot) = question.prepare()?;
        let (model, options) = settings.open().await?;

        let mut messages = self.history.clone();
        messages.push(message);
        let tools = Tools::open(&snapshot, project).await?;
        let mut step = 0;
        loop {
            let events = progress.clone();
            let saturated = AtomicBool::new(false);
            let request = model
                .infer(&messages)
                .options(options.clone())
                .tools(tools.offers())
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
                .map_err(|_| TIMEOUT)?
                .map_err(|error| request_failure(&error))?;
            let calls = response.pending_calls();
            if !calls.is_empty() {
                progress
                    .send(Activity::Update(response.visible_text()))
                    .await
                    .map_err(|_| "Progress could not be displayed.")?;
            }
            let mut replies = Vec::with_capacity(calls.len());
            for call in calls {
                if step == 12 {
                    return Err("Tool limit reached. Try a smaller task.");
                }
                step += 1;
                replies.push(activity::review(&progress, &tools, call, step).await?);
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

    #[test]
    fn recovery_guidance_uses_codes_without_repeating_provider_text() {
        for (code, advice) in [
            (ErrorCode::ContextOverflow, "context limit"),
            (ErrorCode::ContextExhausted, "context limit"),
            (ErrorCode::QuotaExhausted, "quota"),
            (ErrorCode::RateLimited, "later"),
            (ErrorCode::Overloaded, "switch models"),
            (ErrorCode::Refused, "Revise"),
            (ErrorCode::Timeout, "may have processed"),
            (ErrorCode::Transport, "connection"),
            (ErrorCode::Rejected, "attachments"),
            (ErrorCode::Unavailable, "settings"),
        ] {
            let error = Error::from_text(code, "private provider text containing context length");
            let message = request_failure(&error);
            assert!(message.contains(advice));
            assert!(!message.contains("private"));
        }
    }

    #[tokio::test]
    async fn invalid_turns_do_not_enter_history() {
        let mut chat = Conversation::default();
        for (model, text) in [(" ", "Hello"), ("openai/model", " ")] {
            assert!(
                chat.ask(
                    crate::Catalog::default().settings(model.to_owned(), None),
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
