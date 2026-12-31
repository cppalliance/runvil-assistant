//! Drive one turn through model responses and ordered tool reviews.

use assistant_plugins::Tools;
use runvil_context::{Conversation, Projection, Record, TokenBudget, UsageAnchor};
use runvil_types::{InferenceStopReason, ModelId, ToolCall, ToolReply};
use tokio::sync::{mpsc, oneshot};

use crate::{Activity, activity, inference::Inference};

/// How a committed answer ended. Every variant retains its text in follow-ups;
/// incomplete answers require the user to explicitly request further work.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Completion {
    /// The provider reported a normal end.
    Complete,
    /// The provider reported an output token limit.
    TokenLimit,
    /// The provider reported that content filtering interrupted the answer.
    ContentFilter,
    /// No recognized reason for the incomplete answer was recorded.
    Unspecified,
}

impl Completion {
    fn from_stop_reason(reason: &InferenceStopReason) -> Self {
        match reason {
            InferenceStopReason::Stop => Self::Complete,
            InferenceStopReason::Length => Self::TokenLimit,
            InferenceStopReason::ContentFilter => Self::ContentFilter,
            InferenceStopReason::ToolCalls | InferenceStopReason::Unknown(_) => Self::Unspecified,
        }
    }
}

/// The final visible response, which supersedes any streaming preview.
#[derive(Debug)]
pub struct Answer {
    /// Displayable text only.
    pub text: String,
    /// Finality and any recognized provider reason, without raw provider labels.
    pub completion: Completion,
    /// Normalized token total supplied by Runvil for the last inference.
    /// It may be reported or derived from incomplete provider metadata;
    /// this is not an aggregate across the turn.
    pub tokens: Option<u32>,
    /// Effective context window in tokens, if known for this deployment.
    pub window: Option<u32>,
}

const ERROR_LIMIT: u32 = 12;
const OUTPUT_LIMIT: usize = 4 * 1024 * 1024;
const SKIPPED: &str = "Tool limit reached. The remaining requests in this batch were skipped.";

#[derive(Default)]
struct ToolBudget {
    limit: u32,
    step: u32,
    errors: u32,
    bytes: usize,
}

impl ToolBudget {
    fn exhausted(&self) -> bool {
        self.step >= self.limit || self.errors >= ERROR_LIMIT || self.bytes >= OUTPUT_LIMIT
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
#[derive(Debug)]
pub struct Steering {
    request: String,
    text: String,
}

impl Steering {
    /// Maximum number of additional instructions consumed across one turn.
    pub const LIMIT: usize = 8;

    /// Validate a request identifier and user text for a steering instruction.
    ///
    /// # Errors
    /// Returns an error if `request` is blank or exceeds 64 bytes, or if `text`
    /// fails [`assistant_input::validate_text`].
    pub fn new(request: String, text: String) -> Result<Self, &'static str> {
        if request.len() > 64 || request.trim().is_empty() {
            return Err("Invalid message ID.");
        }
        assistant_input::validate_text(&text)?;
        Ok(Self { request, text })
    }

    /// Stable identifier used to match [`Activity::Steered`] to the queued message.
    #[must_use]
    pub fn request(&self) -> &str {
        &self.request
    }

    /// The user's text, without attachments or tool permissions.
    #[must_use]
    pub fn text(&self) -> &str {
        &self.text
    }

    /// Consume this instruction and return its validated `(request, text)` pair.
    #[must_use]
    pub fn into_parts(self) -> (String, String) {
        (self.request, self.text)
    }
}

// Use the same Runvil admission rule before optional discovery and when
// the turn's tools are ready. The estimate covers messages, not schemas.
pub(super) fn check_input(
    sent: &Projection,
    model: &ModelId,
    budget: TokenBudget,
    anchor: Option<&UsageAnchor>,
    follow_up: bool,
) -> Result<(), &'static str> {
    sent.precheck(model, budget, anchor).map_err(|_| {
        if follow_up {
            "The next model request is estimated to exceed the input limit."
        } else {
            "This message is estimated to exceed the model’s input limit. Shorten it or choose a model with a larger context window."
        }
    })
}

fn project(history: &Conversation) -> Result<Projection, &'static str> {
    history
        .project()
        .map_err(|_| "The model returned an invalid tool request.")
}

pub(super) async fn run(
    history: &mut Conversation,
    mut model: impl Inference,
    tools: Tools,
    max_tool_calls: u32,
    progress: mpsc::Sender<Activity>,
    mut steering: mpsc::Receiver<Steering>,
) -> Result<Answer, &'static str> {
    let mut tool_budget = ToolBudget {
        limit: max_tool_calls,
        ..ToolBudget::default()
    };
    let mut remaining = Steering::LIMIT;
    let budget = model.budget();
    let model_id = model.model_id().clone();
    let mut sent = project(history)?;
    check_input(&sent, &model_id, budget, None, false)?;
    let mut anchor = None;
    loop {
        // Let the model finish with the results it has once the budget is spent.
        let exhausted = tool_budget.exhausted();
        let offers = if exhausted { &[] } else { tools.offers() };
        let response = model.request(&sent, offers, &progress).await?;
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
        let max_bytes = budget.tool_reply_bytes(&sent, &response);
        let replies = tool_budget
            .review_batch(calls, &tools, &progress, max_bytes)
            .await?;
        history
            .append_exchange(&response, replies)
            .map_err(|_| "The model returned an invalid tool request.")?;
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
            history
                .push(Record::user(input.text.clone()))
                .map_err(|_| "Conversation could not be prepared.")?;
            instructions.push(input);
            remaining -= 1;
        }
        if !follow_up {
            let text = response.visible_text();
            if text.trim().is_empty() {
                return Err("The model returned no visible answer.");
            }
            return Ok(Answer {
                text,
                completion: Completion::from_stop_reason(response.stop_reason()),
                tokens,
                window,
            });
        }
        // A measurement includes the tool definitions. When we withdraw
        // them, let Runvil estimate the smaller request from scratch.
        if tool_budget.exhausted() && !exhausted {
            anchor = None;
        } else if budget.input_limit().is_some()
            && response
                .usage()
                .is_some_and(|usage| usage.prompt_tokens > 0)
        {
            anchor = sent.anchor(&model_id, &response);
        }
        sent = project(history)?;
        check_input(&sent, &model_id, budget, anchor.as_ref(), true)?;
        // Until the request fits, the queue still owns each instruction.
        for input in instructions {
            let (request, text) = input.into_parts();
            let (committed, stored) = oneshot::channel();
            progress
                .send(Activity::Steered {
                    request,
                    text,
                    committed,
                })
                .await
                .map_err(|_| "Progress could not be displayed.")?;
            stored
                .await
                .map_err(|_| "The steering instruction's save could not be confirmed. No further model request was started.")?;
        }
    }
}

#[cfg(test)]
#[path = "turn_tests.rs"]
mod turn_tests;
