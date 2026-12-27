//! Translate Runvil activity to public items without exposing decision handles.

use assistant_chat::{Activity, Answer, Operation};
use assistant_protocol::{Outcome, Reply, TurnEvent as Event};
use tokio::sync::{mpsc, oneshot};

// Inference has stopped. A result may have been queued just before Stop
// won the select. Keep those records in order, without waiting for a
// sender, presenting another approval or replaying stale preview text.
pub(super) fn finish(
    id: String,
    result: Option<Result<Answer, &'static str>>,
    mut rx: mpsc::Receiver<Activity>,
) -> Vec<Event> {
    let mut events = Vec::new();
    while let Ok(update) = rx.try_recv() {
        if matches!(
            update,
            Activity::Started { .. }
                | Activity::Output { .. }
                | Activity::Blocked { .. }
                | Activity::Update { .. }
                | Activity::Steered { .. }
        ) {
            events.push(progress(&id, update, &mut None));
        }
    }
    events.push(match result {
        Some(Ok(reply)) => Event::Answer(Reply {
            id,
            text: reply.text,
            partial: reply.partial,
            tokens: reply.tokens,
            window: reply.window,
        }),
        Some(Err(message)) => Event::Failed {
            id,
            message: message.into(),
        },
        None => Event::Stopped { id },
    });
    events
}

fn approval_event(id: String, step: u32, operation: Operation) -> Event {
    match operation {
        Operation::Shell {
            command,
            directory,
            timeout_ms,
        } => Event::Review {
            id,
            step,
            command,
            directory,
            timeout_ms,
        },
        Operation::Mcp {
            server,
            tool,
            arguments,
        } => Event::Mcp {
            id,
            step,
            server,
            tool,
            arguments,
        },
        Operation::SearchAttachment { path, query } => Event::Passages {
            id,
            step,
            project: None,
            path,
            query,
        },
        Operation::SearchProjectFile {
            project,
            path,
            query,
        } => Event::Passages {
            id,
            step,
            project: Some(project),
            path,
            query,
        },
        Operation::Grep {
            project,
            path,
            pattern,
            options,
        } => Event::Grep {
            id,
            step,
            project,
            path,
            pattern,
            options,
        },
        Operation::Glob {
            project,
            path,
            pattern,
        } => Event::Glob {
            id,
            step,
            project,
            path,
            pattern,
        },
        Operation::ListDir {
            project,
            path,
            ignore,
        } => Event::ListDir {
            id,
            step,
            project,
            path,
            ignore,
        },
        Operation::Read {
            project,
            path,
            offset,
            limit,
        } => Event::Read {
            id,
            step,
            project,
            path,
            offset,
            limit,
        },
    }
}

pub(super) fn progress(
    id: &str,
    update: Activity,
    review: &mut Option<(u32, oneshot::Sender<bool>)>,
) -> Event {
    let id = id.to_owned();
    match update {
        Activity::Preview(text) => Event::Preview { id, text },
        Activity::Update {
            text,
            tokens,
            window,
        } => Event::Update {
            id,
            text,
            tokens,
            window,
        },
        Activity::Steered { request, text } => Event::Steered { id, request, text },
        Activity::Blocked { step, reason } => Event::Blocked {
            id,
            step,
            reason: reason.into(),
        },
        Activity::Review {
            step,
            operation,
            decision,
        } => {
            *review = Some((step, decision));
            approval_event(id, step, operation)
        }
        Activity::Started { step } => Event::ToolStarted { id, step },
        Activity::Output {
            step,
            approved,
            failed,
            exit,
            duration_ms,
            text,
        } => Event::Output {
            id,
            step,
            outcome: if !approved {
                Outcome::Declined
            } else if failed {
                Outcome::Failed
            } else {
                Outcome::Completed
            },
            exit,
            duration_ms,
            text,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn consumed_input_precedes_the_terminal_record_even_when_buffered() {
        for result in [
            None,
            Some(Err("failed")),
            Some(Ok(Answer {
                text: "done".into(),
                partial: false,
                tokens: None,
                window: None,
            })),
        ] {
            let (tx, rx) = mpsc::channel(1);
            tx.try_send(Activity::Steered {
                request: "message".into(),
                text: "Be brief.".into(),
            })
            .unwrap();
            let events = finish("turn".into(), result, rx);
            assert!(matches!(events.as_slice(), [
                Event::Steered { id, request, text },
                terminal,
            ] if id == "turn" && request == "message" && text == "Be brief." && terminal.is_terminal()));
        }
    }

    #[test]
    fn stop_preserves_queued_results_and_discards_new_reviews() {
        let (tx, rx) = mpsc::channel(5);
        let (decision, mut pending) = oneshot::channel();
        tx.try_send(Activity::Started { step: 1 }).unwrap();
        tx.try_send(Activity::Output {
            step: 1,
            approved: true,
            failed: false,
            exit: Some(0),
            duration_ms: Some(318),
            text: "done".into(),
        })
        .unwrap();
        tx.try_send(Activity::Preview("partial".into())).unwrap();
        tx.try_send(Activity::Update {
            text: "Second step".into(),
            tokens: Some(91),
            window: Some(32_000),
        })
        .unwrap();
        tx.try_send(Activity::Review {
            step: 2,
            operation: Operation::Shell {
                command: "pwd".into(),
                directory: "/".into(),
                timeout_ms: 30_000,
            },
            decision,
        })
        .unwrap();

        let events = finish("turn".into(), None, rx);
        assert!(matches!(events.as_slice(), [
            Event::ToolStarted { step: 1, .. },
            Event::Output { step: 1, outcome: Outcome::Completed, duration_ms: Some(318), text, .. },
            Event::Update { text: update, tokens: Some(91), window: Some(32_000), .. },
            Event::Stopped { id },
        ] if text == "done" && update == "Second step" && id == "turn"));
        assert_eq!(
            pending.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
    }
}
