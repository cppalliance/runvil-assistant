//! Drive one turn through model responses and ordered tool reviews.

use assistant_plugins::Tools;
use runvil_lua::UsageAnchor;
use runvil_types::{InferenceStopReason, Message};
use tokio::sync::mpsc;

use crate::{Activity, Answer, activity, budget, inference::Inference};

const TOOL_LIMIT: u32 = 12;

/// One validated user instruction for the active turn.
pub struct Steering {
    /// Stable identifier used to match [`Activity::Steered`] to the queued message.
    pub request: String,
    /// The user's text, without attachments or tool permissions.
    pub text: String,
}

impl Steering {
    /// Maximum number of additional instructions consumed across one turn.
    pub const LIMIT: usize = 8;
}

pub(super) async fn run(
    messages: &mut Vec<Message>,
    mut model: impl Inference,
    tools: Tools,
    progress: mpsc::Sender<Activity>,
    mut steering: mpsc::Receiver<Steering>,
) -> Result<Answer, &'static str> {
    let mut step = 0;
    let mut remaining = Steering::LIMIT;
    let limit = model.input_limit();
    budget::check_input(limit, messages, None, false)?;
    let mut anchor = None;
    loop {
        // Let the model finish with the results it has once the budget is spent.
        let offers = if step < TOOL_LIMIT {
            tools.offers()
        } else {
            &[]
        };
        let response = model.request(messages, offers, &progress).await?;
        // Requests share the prompt. Summing them would count it repeatedly.
        let tokens = response.usage().map(|usage| usage.total_tokens);
        let window = model.window();
        let calls = response.pending_calls();
        let mut follow_up = !calls.is_empty();
        let update = async || {
            progress
                .send(Activity::Update {
                    text: response.visible_text(),
                    tokens,
                    window,
                })
                .await
                .map_err(|_| "Progress could not be displayed.")
        };
        if follow_up {
            update().await?;
        }
        let max_bytes = budget::reply_bytes(limit, messages, &response);
        let mut replies = Vec::with_capacity(calls.len());
        for call in calls {
            if step >= TOOL_LIMIT {
                return Err("Tool limit reached. Try a smaller task.");
            }
            step += 1;
            replies.push(activity::review(&progress, &tools, call, step, max_bytes).await?);
        }
        let sent = messages.len();
        messages.extend(
            response
                .exchange(replies)
                .map_err(|_| "The model returned an invalid tool request.")?,
        );
        // Keep every call beside its reply. Steering never resolves a review
        // and never resets the tool budget.
        let mut instructions = Vec::new();
        while remaining > 0
            && let Ok(input) = steering.try_recv()
        {
            if !follow_up {
                update().await?;
                follow_up = true;
            }
            messages.push(Message::user(input.text.clone()));
            instructions.push(input);
            remaining -= 1;
        }
        if !follow_up {
            let text = response.visible_text();
            if text.trim().is_empty() {
                return Err("The model returned no visible answer.");
            }
            let partial = !matches!(response.stop_reason(), InferenceStopReason::Stop);
            return Ok(Answer {
                text,
                partial,
                tokens,
                window,
            });
        }
        // A measurement includes the tool definitions. When we withdraw
        // them, let Runvil estimate the smaller request from scratch.
        if step == TOOL_LIMIT && !offers.is_empty() {
            anchor = None;
        } else if limit.is_some()
            && let Some(usage) = response.usage().filter(|usage| usage.prompt_tokens > 0)
        {
            anchor = Some(UsageAnchor::new(
                messages[..sent].to_vec(),
                response.output(),
                usage,
            ));
        }
        budget::check_input(limit, messages, anchor.as_ref(), true)?;
        // Until the request fits, the queue still owns each instruction.
        for Steering { request, text } in instructions {
            progress
                .send(Activity::Steered { request, text })
                .await
                .map_err(|_| "Progress could not be displayed.")?;
        }
    }
}
