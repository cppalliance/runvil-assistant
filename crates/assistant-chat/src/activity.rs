//! A turn's outward events. Previews can lag. Decisions and results cannot.

use std::time::Duration;

use assistant_plugins::{Operation, Tools};
use runvil_types::{ToolCall, ToolReply};
use tokio::sync::{mpsc, oneshot};

/// Public progress for a single request.
pub enum Activity {
    /// An incremental piece of the public answer.
    Preview(String),
    /// Final public text for an intermediate response, before any tool calls.
    /// Supersedes this response's previews, even if some were dropped.
    Update(String),
    /// The caller must display these details before permitting one call.
    Review {
        /// One-based tool call index in this turn.
        step: u32,
        /// Exact operation awaiting approval.
        operation: Operation,
        /// Dropping this handle never authorizes execution.
        decision: oneshot::Sender<bool>,
    },
    /// A tool reached a terminal state, or permission was denied.
    Output {
        /// The index assigned in the review.
        step: u32,
        /// Whether permission was granted.
        approved: bool,
        /// Permission was granted but the plugin could not complete the call.
        failed: bool,
        /// Shell status when the plugin supplied one.
        exit: Option<i32>,
        /// The plugin output or a safe description of the failure.
        text: String,
    },
}

pub(super) async fn review(
    progress: &mpsc::Sender<Activity>,
    tools: &Tools,
    call: &ToolCall,
    step: u32,
) -> Result<ToolReply, &'static str> {
    let operation = tools
        .describe(call)
        .ok_or("The model requested an unavailable tool.")?;
    let declined = match operation {
        Operation::Shell { .. } => "The user declined this command.",
        Operation::ListDir { .. } => "The user declined this directory listing.",
        Operation::Glob { .. } => "The user declined this file search.",
        Operation::Grep { .. } => "The user declined this content search.",
        Operation::Read { .. } => "The user declined this file read.",
    };
    let (decision, wait) = oneshot::channel();
    progress
        .send(Activity::Review {
            step,
            operation,
            decision,
        })
        .await
        .map_err(|_| "Approval unavailable.")?;
    let approved = tokio::time::timeout(Duration::from_secs(300), wait)
        .await
        .map_err(|_| "Tool approval timed out.")?
        .map_err(|_| "Approval canceled.")?;
    let result = if approved {
        tools.run(call).await
    } else {
        Err(declined)
    };
    let (text, exit, reply) = match result {
        Ok(result) => (result.output, result.exit_code, result.reply),
        Err(message) => (message.to_owned(), None, ToolReply::error(call, message)),
    };
    progress
        .send(Activity::Output {
            step,
            approved,
            failed: approved && reply.is_error,
            exit,
            text,
        })
        .await
        .map_err(|_| "Tool result could not be displayed.")?;
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_single_slot_consumer_can_decline_and_continue() {
        let tools = Tools::open(&assistant_plugins::Snapshot::default(), None)
            .await
            .unwrap();
        let call = ToolCall {
            id: "step".into(),
            name: "Shell".into(),
            arguments: [("command".to_owned(), "pwd".into())].into_iter().collect(),
            executor: runvil_types::ToolExecutor::Client,
        };
        let (tx, mut rx) = mpsc::channel(1);
        tx.try_send(Activity::Preview("Checking".into())).unwrap();
        let producer = async {
            tx.send(Activity::Update("Checking the directory.".into()))
                .await
                .unwrap();
            review(&tx, &tools, &call, 1).await.unwrap()
        };
        let consumer = async {
            assert!(matches!(rx.recv().await, Some(Activity::Preview(_))));
            assert!(matches!(rx.recv().await, Some(Activity::Update(_))));
            let Some(Activity::Review {
                decision, step: 1, ..
            }) = rx.recv().await
            else {
                panic!("expected the first review");
            };
            decision.send(false).unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Output {
                    approved: false,
                    step: 1,
                    ..
                })
            ));
        };
        let (reply, ()) = tokio::time::timeout(Duration::from_secs(2), async {
            tokio::join!(producer, consumer)
        })
        .await
        .unwrap();
        assert!(reply.is_error);
    }
}
