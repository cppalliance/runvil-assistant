//! A turn's outward events. Previews can lag. Decisions and results cannot.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use assistant_plugins::{Callbacks, Tools};
use runvil_host::plugin::{Approval, PermissionRequest};
use runvil_types::{BoxFuture, ToolCall, ToolReply};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time;

/// Outcome of one tool invocation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ToolOutcome {
    /// Executed and returned a non-error result (including optional-denial fallback).
    Completed {
        /// Execution time excluding human review waits, in milliseconds.
        duration_ms: u32,
    },
    /// Executed (or unbound) and returned a tool error.
    Failed {
        /// Execution time excluding human review waits, in milliseconds.
        duration_ms: u32,
    },
    /// Denied by human review with an error result; no execution duration is reported.
    Declined,
}

/// Progress and durable handoffs for a single request.
/// Acknowledge durable handoffs only after committing them. Dropping an
/// acknowledgment stops the turn; it never authorizes an invocation.
pub enum Activity {
    /// Private model history, never sent to the interface.
    Checkpoint {
        /// Opaque state accepted by [`crate::Conversation::restore_checkpoint`].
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
        /// Normalized token total supplied by Runvil for this inference.
        /// It may be reported or derived from incomplete provider metadata;
        /// this is not an aggregate across the turn.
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
        /// Confirm the durable consumption record before the next inference.
        /// This record does not establish that the provider executed a request.
        committed: oneshot::Sender<()>,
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
        /// Terminal outcome of the invocation, including execution duration when not declined.
        outcome: ToolOutcome,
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

type ApproveCallback = Arc<dyn Fn(PermissionRequest) -> BoxFuture<'static, Approval> + Send + Sync>;
type OutputCallback = Arc<dyn Fn(&str) + Send + Sync>;

pub(super) async fn review(
    progress: &mpsc::Sender<Activity>,
    tools: &Tools,
    call: &ToolCall,
    step: u32,
    max_bytes: usize,
) -> Result<(ToolReply, usize), &'static str> {
    run_reviewed(progress, call, step, max_bytes, |approve, output| {
        tools.run_with(
            call,
            Callbacks::new(move |request| approve(request), move |text| output(text)),
        )
    })
    .await
}

async fn run_reviewed<F, Fut>(
    progress: &mpsc::Sender<Activity>,
    call: &ToolCall,
    step: u32,
    max_bytes: usize,
    dispatch: F,
) -> Result<(ToolReply, usize), &'static str>
where
    F: FnOnce(ApproveCallback, OutputCallback) -> Fut,
    Fut: Future<Output = Result<assistant_plugins::Execution, String>>,
{
    record_invocation(progress, call, step).await?;
    let denied = Arc::new(AtomicBool::new(false));
    let (abort_tx, mut abort_rx) = watch::channel(None);
    let waiting = Arc::new(Mutex::new(Duration::ZERO));
    let sequence = AtomicU32::new(0);
    let events = progress.clone();
    let sink = progress.clone();
    let declined = Arc::clone(&denied);
    let wait_time = Arc::clone(&waiting);
    let approve: ApproveCallback = Arc::new(move |permission| {
        let request = sequence.fetch_add(1, Ordering::Relaxed) + 1;
        let events = events.clone();
        let declined = Arc::clone(&declined);
        let abort_tx = abort_tx.clone();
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
            match result {
                Ok(true) => {
                    *wait_time.lock().expect("review duration") += start.elapsed();
                    Approval::AllowOnce
                }
                Ok(false) => {
                    *wait_time.lock().expect("review duration") += start.elapsed();
                    declined.store(true, Ordering::Relaxed);
                    Approval::Deny
                }
                Err(reason) => {
                    abort_tx.send_if_modified(|current| {
                        if current.is_none() {
                            *current = Some(reason);
                            true
                        } else {
                            false
                        }
                    });
                    std::future::pending::<Approval>().await
                }
            }
        })
    });
    let output: OutputCallback = Arc::new(move |text| {
        let _ = sink.try_send(Activity::ToolProgress {
            step,
            text: text.to_owned(),
        });
    });
    let start = Instant::now();
    let run = dispatch(approve, output);
    let abort = async {
        let _ = abort_rx.wait_for(Option::is_some).await;
        *abort_rx.borrow()
    };
    let result = tokio::select! {
        biased;
        Some(reason) = abort => return Err(reason),
        result = run => result,
    };
    if let Some(reason) = *abort_rx.borrow() {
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
    let ok = result.is_ok();
    let (text, reply) = match result {
        Ok(result) => {
            let reply = result.reply(max_bytes);
            (result.output, reply)
        }
        Err(message) => {
            let reply = ToolReply::error(call, &message);
            (message, reply)
        }
    };
    let outcome = if ok {
        if reply.is_error {
            ToolOutcome::Failed {
                duration_ms: elapsed_ms,
            }
        } else {
            ToolOutcome::Completed {
                duration_ms: elapsed_ms,
            }
        }
    } else if denied {
        ToolOutcome::Declined
    } else {
        ToolOutcome::Failed {
            duration_ms: elapsed_ms,
        }
    };
    let bytes = text.len();
    let (committed, stored) = oneshot::channel();
    progress
        .send(Activity::Output {
            committed,
            step,
            outcome,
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

    fn fixture_model() -> runvil_types::ModelDescriptor {
        runvil_types::ModelDescriptor::new(
            runvil_types::ModelId::new("fixture", "model").unwrap(),
            "Fixture",
            None,
            None,
        )
    }

    #[tokio::test]
    async fn an_unbound_call_is_recorded_and_returns_the_catalog_refusal_without_review() {
        use assistant_input::Snapshot;
        use assistant_plugins::ThreadPlugins;
        let tools = ThreadPlugins::default()
            .turn(
                &Snapshot::default(),
                None,
                Some(&[]),
                &fixture_model(),
                None,
            )
            .await
            .unwrap();
        let call = ToolCall::from_parts("outer-id", "UnknownTool", serde_json::json!({})).unwrap();
        let expected = tools
            .run_with(
                &call,
                Callbacks::new(|_| Box::pin(async { Approval::Deny }), |_| {}),
            )
            .await
            .err()
            .unwrap();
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
                outcome: ToolOutcome::Failed { .. },
                text,
                committed,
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
        use assistant_input::Snapshot;
        use assistant_plugins::ThreadPlugins;
        let tools = ThreadPlugins::default()
            .turn(
                &Snapshot::new(vec![("note".into(), "private result".into())]).unwrap(),
                None,
                None,
                &fixture_model(),
                None,
            )
            .await
            .unwrap();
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
                    outcome: ToolOutcome::Completed { duration_ms: 12 },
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
                Err("execution failed".into()),
                false,
                27,
            ),
            async {
                let Some(Activity::Output {
                    outcome: ToolOutcome::Failed { duration_ms: 27 },
                    text,
                    committed,
                    ..
                }) = rx.recv().await
                else {
                    panic!("expected failure with duration");
                };
                assert_eq!(text, "execution failed");
                committed.send(()).unwrap();
            }
        );
        let (reply, _) = result.unwrap();
        assert!(reply.is_error);
        let (result, ()) = tokio::join!(
            emit_result(
                &tx,
                &call,
                3,
                1024,
                Err("permission denied".into()),
                true,
                12,
            ),
            async {
                let Some(Activity::Output {
                    outcome: ToolOutcome::Declined,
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
        use assistant_input::Snapshot;
        use assistant_plugins::ThreadPlugins;
        let tools = ThreadPlugins::default()
            .turn(
                &Snapshot::new(Vec::new()).unwrap(),
                None,
                None,
                &fixture_model(),
                None,
            )
            .await
            .unwrap();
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

    #[tokio::test]
    async fn dropping_review_decision_aborts_immediately_without_post_denial_work() {
        let call = ToolCall::from_parts("id", "Archive", serde_json::json!({})).unwrap();
        let post_denial = Arc::new(AtomicBool::new(false));
        let ran_after_first = Arc::clone(&post_denial);
        let (tx, mut rx) = mpsc::channel(4);
        let (result, ()) = tokio::join!(
            run_reviewed(&tx, &call, 1, 1024, |approve, _output| async move {
                let first = approve(PermissionRequest::new("archive.prepare", "winter")).await;
                ran_after_first.store(true, Ordering::SeqCst);
                if first == Approval::Deny {
                    let _ = approve(PermissionRequest::new("archive.fallback", "local")).await;
                }
                Err("should not continue after canceled review".into())
            }),
            async {
                let Some(Activity::ToolStarted { committed, .. }) = rx.recv().await else {
                    panic!("expected durable invocation intent");
                };
                committed.send(()).unwrap();
                let Some(Activity::Review {
                    step: 1,
                    request: 1,
                    decision,
                    ..
                }) = rx.recv().await
                else {
                    panic!("expected first review");
                };
                drop(decision);
            }
        );
        assert_eq!(result.unwrap_err(), "Approval canceled.");
        assert!(!post_denial.load(Ordering::SeqCst));
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn explicit_denial_returns_deny_so_optional_permission_fallback_can_run() {
        let call = ToolCall::from_parts("id", "Archive", serde_json::json!({})).unwrap();
        let saw_deny = Arc::new(AtomicBool::new(false));
        let recorded = Arc::clone(&saw_deny);
        let (tx, mut rx) = mpsc::channel(4);
        let (result, ()) = tokio::join!(
            run_reviewed(&tx, &call, 1, 1024, |approve, _output| async move {
                let decision = approve(PermissionRequest::new("archive.publish", "public")).await;
                recorded.store(decision == Approval::Deny, Ordering::SeqCst);
                Err("permission denied".into())
            }),
            async {
                let Some(Activity::ToolStarted { committed, .. }) = rx.recv().await else {
                    panic!("expected durable invocation intent");
                };
                committed.send(()).unwrap();
                let Some(Activity::Review { decision, .. }) = rx.recv().await else {
                    panic!("expected review");
                };
                decision.send(false).unwrap();
                let Some(Activity::Output {
                    outcome: ToolOutcome::Declined,
                    committed,
                    ..
                }) = rx.recv().await
                else {
                    panic!("expected denial output");
                };
                committed.send(()).unwrap();
            }
        );
        assert!(saw_deny.load(Ordering::SeqCst));
        let (reply, _) = result.unwrap();
        assert!(reply.is_error);
        assert!(rx.try_recv().is_err());
    }
}
