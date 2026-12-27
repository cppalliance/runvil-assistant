//! Drive one turn through model responses and ordered tool reviews.

use assistant_plugins::Tools;
use runvil_lua::UsageAnchor;
use runvil_types::{InferenceStopReason, Message, ToolCall, ToolReply};
use tokio::sync::mpsc;

use crate::{Activity, Answer, activity, budget, inference::Inference};

const TOOL_LIMIT: u32 = 64;
const ERROR_LIMIT: u32 = 12;
const OUTPUT_LIMIT: usize = 4 * 1024 * 1024;
const SKIPPED: &str = "Tool limit reached. The remaining requests in this batch were skipped.";

#[derive(Default)]
struct ToolBudget {
    step: u32,
    errors: u32,
    bytes: usize,
}

impl ToolBudget {
    fn exhausted(&self) -> bool {
        self.step >= TOOL_LIMIT || self.errors >= ERROR_LIMIT || self.bytes >= OUTPUT_LIMIT
    }

    async fn review_batch(
        &mut self,
        calls: Vec<&ToolCall>,
        tools: &Tools,
        progress: &mpsc::Sender<Activity>,
        max_bytes: usize,
    ) -> Result<Vec<ToolReply>, &'static str> {
        let mut replies = Vec::with_capacity(calls.len());
        let mut calls = calls.into_iter();
        // Keep the result that crossed the threshold, then stop dispatching.
        while !self.exhausted()
            && let Some(call) = calls.next()
        {
            self.step += 1;
            let (reply, bytes) =
                activity::review(progress, tools, call, self.step, max_bytes).await?;
            self.errors += u32::from(reply.is_error);
            self.bytes += bytes;
            replies.push(reply);
        }
        // Pair every call for Runvil, but retain one notice for the skipped batch.
        if !calls.as_slice().is_empty() {
            progress
                .send(Activity::Blocked {
                    step: self.step + 1,
                    reason: SKIPPED,
                })
                .await
                .map_err(|_| "Tool result could not be displayed.")?;
            replies.extend(calls.map(|call| ToolReply::error(call, SKIPPED)));
        }
        Ok(replies)
    }
}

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

// Use the same Runvil admission rule before optional discovery and when
// the turn's tools are ready. The estimate covers messages, not schemas.
pub(super) fn check_initial(limit: Option<u32>, messages: &[Message]) -> Result<(), &'static str> {
    budget::check_input(limit, messages, None, false)
}

pub(super) async fn run(
    messages: &mut Vec<Message>,
    mut model: impl Inference,
    tools: Tools,
    progress: mpsc::Sender<Activity>,
    mut steering: mpsc::Receiver<Steering>,
) -> Result<Answer, &'static str> {
    let mut tool_budget = ToolBudget::default();
    let mut remaining = Steering::LIMIT;
    let limit = model.input_limit();
    check_initial(limit, messages)?;
    let mut anchor = None;
    loop {
        // Let the model finish with the results it has once the budget is spent.
        let exhausted = tool_budget.exhausted();
        let offers = if exhausted { &[] } else { tools.offers() };
        let response = model.request(messages, offers, &progress).await?;
        // Requests share the prompt. Summing them would count it repeatedly.
        let tokens = response.usage().map(|usage| usage.total_tokens);
        let window = model.window();
        let calls = response.pending_calls();
        let mut follow_up = !calls.is_empty();
        if follow_up && exhausted {
            return Err("Tool limit reached. Try a smaller task.");
        }
        let update = async |budget: &mut ToolBudget| {
            let text = response.visible_text();
            budget.bytes += text.len();
            progress
                .send(Activity::Update {
                    text,
                    tokens,
                    window,
                })
                .await
                .map_err(|_| "Progress could not be displayed.")
        };
        if follow_up {
            update(&mut tool_budget).await?;
        }
        let max_bytes = budget::reply_bytes(limit, messages, &response);
        let replies = tool_budget
            .review_batch(calls, &tools, &progress, max_bytes)
            .await?;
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
                update(&mut tool_budget).await?;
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
        if tool_budget.exhausted() && !exhausted {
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

#[cfg(test)]
#[path = "turn_tests.rs"]
mod turn_tests;
