//! A turn's outward events. Previews can lag. Decisions and results cannot.

use std::time::{Duration, Instant};

use assistant_plugins::{Operation, Tools};
use runvil_types::{ToolCall, ToolExecutor, ToolReply};
use tokio::sync::{mpsc, oneshot};
use tokio::time;

/// Public progress for a single request.
pub enum Activity {
    /// An incremental piece of the public answer.
    Preview(String),
    /// Final public text for an intermediate response, before tool calls or steering.
    /// Supersedes this response's previews, even if some were dropped.
    Update {
        /// Displayable text, which can be empty for a tool request.
        text: String,
        /// Total tokens reported by this inference, including the prompt.
        tokens: Option<u32>,
        /// Effective context window in tokens, if known for this deployment.
        window: Option<u32>,
    },
    /// A queued instruction entered the input for the next model request.
    Steered {
        /// The request identifier supplied by the caller.
        request: String,
        /// Exact user text added to the turn.
        text: String,
    },
    /// The caller must display these details before permitting one call.
    Review {
        /// One-based tool call index in this turn.
        step: u32,
        /// Exact operation awaiting approval.
        operation: Operation,
        /// Dropping this handle never authorizes execution.
        decision: oneshot::Sender<bool>,
    },
    /// Approval was received and the tool is about to be dispatched.
    Started {
        /// The index assigned in the review.
        step: u32,
    },
    /// A request failed validation or the turn skipped the rest of a batch.
    Blocked {
        /// Index of the blocked request or the first skipped call in a batch.
        step: u32,
        /// Fixed guidance, safe to show the user and model.
        reason: &'static str,
    },
    /// A tool reached a terminal state, or permission was denied.
    Output {
        /// The index assigned in the review.
        step: u32,
        /// Whether permission was granted.
        approved: bool,
        /// Elapsed dispatch time in milliseconds, including failed calls.
        /// A submillisecond call reports zero. Denied calls have no duration.
        duration_ms: Option<u32>,
        /// True for an approved call that returned a tool error. False also
        /// covers denial, nonzero exits and errors reported only in plugin
        /// text. Check `approved` and `exit` separately.
        failed: bool,
        /// Shell status when the plugin supplied one.
        exit: Option<i32>,
        /// The plugin output or a safe description of the failure.
        text: String,
    },
}

// Do not echo unvalidated arguments or names. The model can correct an
// invalid request within the same call budget. Only a new, valid request
// reaches the approval path, even if a previous call was approved.
fn correction(tools: &Tools, call: &ToolCall) -> &'static str {
    if !tools.offers().iter().any(|offer| offer.name == call.name) {
        return "This tool is unavailable. Use a tool offered for this turn.";
    }
    match call.name.as_str() {
        "SearchProjectFile" => {
            "SearchProjectFile needs one exact file path under /project and a short text query. No other options are allowed."
        }
        "SearchAttachment" => {
            "SearchAttachment needs one exact attachment path and a short text query. No project files or other options are allowed."
        }
        "Grep" => {
            "Grep needs an exact attachment or project path and a nonblank pattern of at most 1024 bytes. Set multiline=true for LF or CRLF line breaks. Remove other control characters. Use glob and type only on project directories. Omit both for a single file. Use boolean flags, nonnegative counts and a supported output_mode (content, files_with_matches or count). Omit unknown options."
        }
        "Read" => {
            "Read needs an absolute file path. Use / separators without empty, . or .. segments. Project reads exclude .git metadata. Omit control and text direction characters. Only path, offset and limit are accepted. Use an integer offset and a positive integer limit if supplied."
        }
        "ListDir" => {
            "ListDir needs target_directory under /project. Only ignore_globs, an array of exclusion patterns, is optional."
        }
        "Glob" => {
            "Glob needs target_directory under /project and a file name pattern in glob_pattern. No other options are allowed."
        }
        "Shell" => {
            "Shell needs a command of at most 16 KB and a valid working directory. Avoid control and text direction characters. Scripts can use tabs and line breaks. Use only supported arguments. If supplied, block_until_ms must be a positive integer."
        }
        _ => "Check the arguments against the tool description before requesting it again.",
    }
}

const APPROVAL_TIMEOUT: &str = "Tool approval timed out.";

async fn await_approval(
    progress: &mpsc::Sender<Activity>,
    step: u32,
    wait: oneshot::Receiver<bool>,
    deadline: time::Instant,
) -> Result<bool, &'static str> {
    let approved = time::timeout_at(deadline, wait)
        .await
        .map_err(|_| APPROVAL_TIMEOUT)?
        .map_err(|_| "Approval canceled.")?;
    // Tokio polls the receiver first when the decision and timer are both
    // ready. Require a live review before announcing or starting any tool.
    if time::Instant::now() >= deadline {
        return Err(APPROVAL_TIMEOUT);
    }
    if approved {
        progress
            .send(Activity::Started { step })
            .await
            .map_err(|_| "Tool start could not be displayed.")?;
    }
    Ok(approved)
}

// Report the size of the full Output retained for replay, even when the
// model sees only an excerpt. A blocked call produces no Output.
pub(super) async fn review(
    progress: &mpsc::Sender<Activity>,
    tools: &Tools,
    call: &ToolCall,
    step: u32,
    max_bytes: usize,
) -> Result<(ToolReply, usize), &'static str> {
    if call.executor != ToolExecutor::Client {
        return Err("The model requested an unavailable tool.");
    }
    let Some(operation) = tools.describe(call) else {
        let reason = correction(tools, call);
        progress
            .send(Activity::Blocked { step, reason })
            .await
            .map_err(|_| "Tool result could not be displayed.")?;
        return Ok((ToolReply::error(call, reason), 0));
    };
    let declined = match operation {
        Operation::Mcp { .. } => "The user declined this MCP tool call.",
        Operation::Shell { .. } => "The user declined this command.",
        Operation::ListDir { .. } => "The user declined this directory listing.",
        Operation::Glob { .. } => "The user declined this file search.",
        Operation::Grep { .. } => "The user declined this content search.",
        Operation::SearchAttachment { .. } | Operation::SearchProjectFile { .. } => {
            "The user declined this passage search."
        }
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
    let deadline = time::Instant::now() + Duration::from_secs(300);
    let approved = await_approval(progress, step, wait, deadline).await?;
    let (result, duration_ms) = if approved {
        let start = Instant::now();
        let result = tools.run(call).await;
        let elapsed = u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX);
        (result, Some(elapsed))
    } else {
        (Err(declined), None)
    };
    let (text, exit, reply) = match result {
        Ok(result) => {
            let reply = result.reply(max_bytes);
            (result.output, result.exit_code, reply)
        }
        Err(message) => (message.to_owned(), None, ToolReply::error(call, message)),
    };
    let bytes = text.len();
    progress
        .send(Activity::Output {
            step,
            approved,
            duration_ms,
            failed: approved && reply.is_error,
            exit,
            text,
        })
        .await
        .map_err(|_| "Tool result could not be displayed.")?;
    Ok((reply, bytes))
}

#[cfg(test)]
mod tests {
    use assistant_plugins::{Snapshot, ThreadPlugins};

    use super::*;

    #[tokio::test]
    async fn a_ready_but_expired_approval_cannot_start_a_tool() {
        let (tx, mut rx) = mpsc::channel(1);
        let (decision, wait) = oneshot::channel();
        let deadline = time::Instant::now();
        decision.send(true).unwrap();
        assert_eq!(
            await_approval(&tx, 1, wait, deadline).await,
            Err(APPROVAL_TIMEOUT)
        );
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn invalid_calls_report_one_failure_without_an_approval() {
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), None)
            .await
            .unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let call = ToolCall {
            id: "bad".into(),
            name: "Read".into(),
            arguments: [("path".to_owned(), "private".into())]
                .into_iter()
                .collect(),
            executor: ToolExecutor::Client,
        };
        let (reply, bytes) = review(&tx, &tools, &call, 3, 256).await.unwrap();
        assert!(reply.is_error);
        assert_eq!(bytes, 0);
        let Some(Activity::Blocked { step: 3, reason }) = rx.recv().await else {
            panic!("expected a validation failure");
        };
        assert!(reason.contains("absolute file path") && !reason.contains("private"));
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn failed_dispatch_reports_duration_only_to_the_caller() {
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), None)
            .await
            .unwrap();
        let call = ToolCall {
            id: "missing".into(),
            name: "Read".into(),
            arguments: [("path".to_owned(), "/missing".into())]
                .into_iter()
                .collect(),
            executor: ToolExecutor::Client,
        };
        let (tx, mut rx) = mpsc::channel(1);
        let approve = async {
            let Some(Activity::Review { decision, .. }) = rx.recv().await else {
                panic!("expected review");
            };
            decision.send(true).unwrap();
            assert!(matches!(
                rx.recv().await,
                Some(Activity::Started { step: 1 })
            ));
            let Some(Activity::Output {
                step: 1,
                approved: true,
                failed: true,
                duration_ms: Some(_),
                text,
                ..
            }) = rx.recv().await
            else {
                panic!("expected a timed failure");
            };
            text
        };
        let (reply, text) = tokio::join!(review(&tx, &tools, &call, 1, 256), approve);
        let (reply, bytes) = reply.unwrap();
        assert_eq!(bytes, text.len());
        assert_eq!(reply, ToolReply::error(&call, text));
    }

    #[tokio::test]
    async fn losing_the_decision_or_progress_channel_prevents_dispatch() {
        let snapshot = Snapshot::new(vec![("note".into(), "original".into())]).unwrap();
        let tools = ThreadPlugins::default()
            .turn(&snapshot, None)
            .await
            .unwrap();
        let shell = |command: &str| ToolCall {
            id: "step".into(),
            name: "Shell".into(),
            arguments: [("command".to_owned(), command.into())]
                .into_iter()
                .collect(),
            executor: ToolExecutor::Client,
        };
        let write = shell("printf changed > /note");
        for approve in [false, true] {
            let (tx, mut rx) = mpsc::channel(1);
            let disconnect = async {
                let Some(Activity::Review { decision, .. }) = rx.recv().await else {
                    panic!("expected review");
                };
                if approve {
                    rx.close();
                    decision.send(true).unwrap();
                } else {
                    drop(decision);
                }
            };
            let (result, ()) = tokio::join!(review(&tx, &tools, &write, 1, 256), disconnect);
            assert!(result.is_err());
            assert!(rx.try_recv().is_err());
        }
        let read = tools.run(&shell("cat /note")).await.unwrap();
        assert_eq!(read.output, "original\n");
    }

    #[tokio::test]
    async fn a_single_slot_consumer_can_decline_and_continue() {
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), None)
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
            tx.send(Activity::Update {
                text: "Checking the directory.".into(),
                tokens: None,
                window: None,
            })
            .await
            .unwrap();
            review(&tx, &tools, &call, 1, 256).await.unwrap()
        };
        let consumer = async {
            assert!(matches!(rx.recv().await, Some(Activity::Preview(_))));
            assert!(matches!(rx.recv().await, Some(Activity::Update { .. })));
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
                    duration_ms: None,
                    step: 1,
                    ..
                })
            ));
        };
        let ((reply, bytes), ()) = tokio::time::timeout(Duration::from_secs(2), async {
            tokio::join!(producer, consumer)
        })
        .await
        .unwrap();
        assert!(reply.is_error);
        assert_eq!(bytes, "The user declined this command.".len());
        assert!(rx.try_recv().is_err());
    }
}
