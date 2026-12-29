//! A turn's outward events. Previews can lag. Decisions and results cannot.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use assistant_plugins::{Callbacks, Tools};
use runvil_host::plugin::{Approval, PermissionRequest};
use runvil_types::{ToolCall, ToolExecutor, ToolReply};
use tokio::sync::{mpsc, oneshot};
use tokio::time;

/// Progress and durable handoffs for a single request.
/// Acknowledge durable handoffs only after committing them. Dropping an
/// acknowledgment stops the turn; it never authorizes an invocation.
pub enum Activity {
    /// Private model history, never sent to the interface.
    Checkpoint {
        /// Opaque state accepted by [`crate::Conversation::restore`].
        state: String,
        /// Confirm the state is durable before the answer becomes current.
        committed: oneshot::Sender<()>,
    },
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
        /// Question identity within this invocation.
        request: u32,
        /// Plugin-supplied description; the host does not interpret its policy.
        permission: PermissionRequest,
        /// Dropping this handle never authorizes execution.
        decision: oneshot::Sender<bool>,
    },
    /// An offered tool is beginning its invocation.
    ToolStarted {
        /// One-based invocation index.
        step: u32,
        /// Rendered tool name.
        name: String,
        /// Confirm durable invocation intent before entering the plugin.
        committed: oneshot::Sender<()>,
    },
    /// Public text reported by the plugin.
    ToolProgress {
        /// Invocation reporting progress.
        step: u32,
        /// Plugin-supplied public status.
        text: String,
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
        /// Confirm the outcome is durable before another model request.
        committed: oneshot::Sender<()>,
        /// The index assigned in the review.
        step: u32,
        /// Whether the invocation was authorized or the plugin completed a
        /// narrower operation after an optional permission was denied.
        approved: bool,
        /// Elapsed dispatch time in milliseconds, including failed calls.
        /// A submillisecond call reports zero. Denied calls have no duration.
        duration_ms: Option<u32>,
        /// True for an approved call that returned a tool error. False also
        /// covers denial, nonzero exits and errors reported only in plugin
        /// text. Check `approved` and `exit` separately.
        failed: bool,
        /// Structured status when available; never inferred from plugin text.
        exit: Option<i32>,
        /// The plugin output or a safe description of the failure.
        text: String,
    },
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
async fn record_invocation(
    progress: &mpsc::Sender<Activity>,
    call: &ToolCall,
    step: u32,
) -> Result<(), &'static str> {
    let (committed, stored) = oneshot::channel();
    progress
        .send(Activity::ToolStarted {
            step,
            name: call.name.clone(),
            committed,
        })
        .await
        .map_err(|_| "Tool start could not be displayed.")?;
    stored
        .await
        .map_err(|_| "Tool start could not be saved. No tool was dispatched.")
}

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
    record_invocation(progress, call, step).await?;
    let denied = Arc::new(AtomicBool::new(false));
    let failure = Arc::new(Mutex::new(None));
    let waiting = Arc::new(Mutex::new(Duration::ZERO));
    let sequence = AtomicU32::new(0);
    let events = progress.clone();
    let sink = progress.clone();
    let declined = Arc::clone(&denied);
    let lost = Arc::clone(&failure);
    let wait_time = Arc::clone(&waiting);
    let callbacks = Callbacks::new(
        move |permission| {
            let request = sequence.fetch_add(1, Ordering::Relaxed) + 1;
            let events = events.clone();
            let declined = Arc::clone(&declined);
            let lost = Arc::clone(&lost);
            let wait_time = Arc::clone(&wait_time);
            Box::pin(async move {
                let start = Instant::now();
                let (decision, receive) = oneshot::channel();
                let result = async {
                    events
                        .send(Activity::Review {
                            step,
                            request,
                            permission,
                            decision,
                        })
                        .await
                        .map_err(|_| "Approval unavailable.")?;
                    await_approval(
                        &events,
                        step,
                        receive,
                        time::Instant::now() + Duration::from_secs(300),
                    )
                    .await
                }
                .await;
                *wait_time.lock().expect("review duration") += start.elapsed();
                if result == Ok(true) {
                    Approval::AllowOnce
                } else {
                    declined.store(true, Ordering::Relaxed);
                    if let Err(reason) = result {
                        *lost.lock().expect("review failure") = Some(reason);
                    }
                    Approval::Deny
                }
            })
        },
        move |text| {
            let _ = sink.try_send(Activity::ToolProgress {
                step,
                text: text.to_owned(),
            });
        },
    );
    let start = Instant::now();
    let result = tools.run_with(call, callbacks).await;
    if let Some(reason) = *failure.lock().expect("review failure") {
        return Err(reason);
    }
    let elapsed = start
        .elapsed()
        .saturating_sub(*waiting.lock().expect("review duration"));
    let duration_ms = u32::try_from(elapsed.as_millis()).unwrap_or(u32::MAX);
    emit_result(
        progress,
        call,
        step,
        max_bytes,
        result,
        denied.load(Ordering::Relaxed),
        duration_ms,
    )
    .await
}

async fn emit_result(
    progress: &mpsc::Sender<Activity>,
    call: &ToolCall,
    step: u32,
    max_bytes: usize,
    result: Result<assistant_plugins::Execution, String>,
    denied: bool,
    elapsed_ms: u32,
) -> Result<(ToolReply, usize), &'static str> {
    // A plugin can honor a denied optional capability and finish a narrower
    // operation successfully. Its result owns the invocation's outcome.
    let approved = result.is_ok() || !denied;
    let duration_ms = approved.then_some(elapsed_ms);
    let (text, exit, reply) = match result {
        Ok(result) => {
            let reply = result.reply(max_bytes);
            (result.output, result.exit_code, reply)
        }
        Err(message) => {
            let reply = ToolReply::error(call, &message);
            (message, None, reply)
        }
    };
    let bytes = text.len();
    let (committed, stored) = oneshot::channel();
    progress
        .send(Activity::Output {
            committed,
            step,
            approved,
            duration_ms,
            failed: approved && reply.is_error,
            exit,
            text,
        })
        .await
        .map_err(|_| "Tool result could not be displayed.")?;
    stored
        .await
        .map_err(|_| "Tool result could not be saved. Check the activity before retrying.")?;
    Ok((reply, bytes))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn an_unbound_call_is_recorded_and_returns_the_catalog_refusal_without_review() {
        use assistant_plugins::{Snapshot, ThreadPlugins};
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::default(), None, Some(&[]))
            .await
            .unwrap();
        let tools = crate::conversation::render_tools(tools).await;
        let call = ToolCall::from_parts("outer-id", "UnknownTool", serde_json::json!({})).unwrap();
        let expected = tools.run(&call).await.err().unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let (result, ()) = tokio::join!(review(&tx, &tools, &call, 1, 1024), async {
            let Some(Activity::ToolStarted {
                step: 1,
                name,
                committed,
            }) = rx.recv().await
            else {
                panic!("expected durable invocation intent");
            };
            assert_eq!(name, "UnknownTool");
            committed.send(()).unwrap();
            let Some(Activity::Output {
                step: 1,
                approved: true,
                failed: true,
                text,
                committed,
                ..
            }) = rx.recv().await
            else {
                panic!("expected the catalog refusal without a permission question");
            };
            assert_eq!(text, expected);
            committed.send(()).unwrap();
        });
        let (reply, bytes) = result.unwrap();
        assert_eq!(reply, ToolReply::error(&call, &expected));
        assert_eq!(bytes, expected.len());
        assert!(rx.try_recv().is_err());
    }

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
    async fn denied_optional_permission_does_not_discard_successful_plugin_output() {
        use assistant_plugins::{Snapshot, ThreadPlugins};
        let tools = ThreadPlugins::default()
            .turn(
                &Snapshot::new(vec![("note".into(), "private result".into())]).unwrap(),
                None,
                None,
            )
            .await
            .unwrap();
        let tools = crate::conversation::render_tools(tools).await;
        let call = ToolCall::from_parts("id", "Read", serde_json::json!({"path":"/note"})).unwrap();
        let result = tools
            .run_with(
                &call,
                Callbacks::new(|_| Box::pin(async { Approval::AllowOnce }), |_| {}),
            )
            .await;
        let (tx, mut rx) = mpsc::channel(1);
        let (result, ()) =
            tokio::join!(emit_result(&tx, &call, 1, 1024, result, true, 12), async {
                let Some(Activity::Output {
                    approved: true,
                    failed: false,
                    duration_ms: Some(12),
                    text,
                    committed,
                    ..
                }) = rx.recv().await
                else {
                    panic!("expected successful output");
                };
                assert!(text.contains("private result"));
                committed.send(()).unwrap();
            });
        let (reply, _) = result.unwrap();
        assert!(!reply.is_error);
        let (result, ()) = tokio::join!(
            emit_result(
                &tx,
                &call,
                2,
                1024,
                Err("permission denied".into()),
                true,
                12,
            ),
            async {
                let Some(Activity::Output {
                    approved: false,
                    duration_ms: None,
                    committed,
                    ..
                }) = rx.recv().await
                else {
                    panic!("expected denial");
                };
                committed.send(()).unwrap();
            }
        );
        let (reply, _) = result.unwrap();
        assert!(reply.is_error);
    }

    #[tokio::test]
    async fn invocation_waits_for_durable_intent_and_stops_if_it_cannot_be_saved() {
        use assistant_plugins::{Snapshot, ThreadPlugins};
        let tools = ThreadPlugins::default()
            .turn(&Snapshot::new(Vec::new()).unwrap(), None, None)
            .await
            .unwrap();
        let tools = crate::conversation::render_tools(tools).await;
        let call = ToolCall::from_parts("id", "Read", serde_json::json!({"path":"/note"})).unwrap();
        let (tx, mut rx) = mpsc::channel(1);
        let run = review(&tx, &tools, &call, 1, 1024);
        tokio::pin!(run);
        let committed = tokio::select! {
            result = &mut run => panic!("invocation finished before durable intent: {result:?}"),
            event = rx.recv() => {
                let Some(Activity::ToolStarted { committed, .. }) = event else { panic!("expected invocation intent"); };
                committed
            }
        };
        assert!(rx.try_recv().is_err());
        drop(committed);
        assert!(run.await.unwrap_err().contains("No tool was dispatched"));
        assert!(rx.try_recv().is_err());
    }
}
