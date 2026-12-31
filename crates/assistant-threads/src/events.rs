//! Translate Runvil activity to public items without exposing decision handles.

use assistant_chat::{Activity, Answer, Completion, ToolOutcome};
use assistant_protocol::{IncompleteReason, Outcome, Reply, TurnEvent as Event};
use tokio::sync::{mpsc, oneshot};

// Inference has stopped. A result may have been queued just before Stop
// won the select. Keep those records in order, without waiting for a
// sender or presenting another approval. Only a successful answer supersedes
// the final public preview; cancellation keeps its own terminal outcome.
pub(super) fn finish(
    id: String,
    result: Option<Result<Answer, &'static str>>,
    mut rx: mpsc::Receiver<Activity>,
    elapsed_ms: u32,
) -> Vec<Event> {
    let mut events = Vec::new();
    let retain_preview = !matches!(result, Some(Ok(_)));
    while let Ok(update) = rx.try_recv() {
        if (retain_preview || !matches!(update, Activity::Preview(_)))
            && let (Some(event), _) = progress(&id, update)
        {
            events.push(event);
        }
    }
    events.push(match result {
        Some(Ok(reply)) => {
            let (partial, incomplete_reason) = match reply.completion {
                Completion::Complete => (false, None),
                Completion::TokenLimit => (true, Some(IncompleteReason::TokenLimit)),
                Completion::ContentFilter => (true, Some(IncompleteReason::ContentFilter)),
                Completion::Unspecified => (true, None),
            };
            Event::Answer(Reply {
                id,
                text: reply.text,
                partial,
                incomplete_reason,
                elapsed_ms,
                tokens: reply.tokens,
                window: reply.window,
            })
        }
        Some(Err(message)) => Event::Failed {
            id,
            message: message.into(),
        },
        None => Event::Stopped { id },
    });
    events
}

pub(super) fn progress(id: &str, update: Activity) -> (Option<Event>, Option<oneshot::Sender<()>>) {
    let id = id.to_owned();
    let mut acknowledgment = None;
    let event = match update {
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
        Activity::Steered {
            request,
            text,
            committed,
        } => {
            acknowledgment = Some(committed);
            Event::Steered { id, request, text }
        }
        Activity::Blocked { step, reason } => Event::Blocked {
            id,
            step,
            reason: reason.into(),
        },
        Activity::Review { .. } | Activity::Checkpoint { .. } => return (None, None),
        Activity::ToolStarted {
            step,
            name,
            committed,
        } => {
            acknowledgment = Some(committed);
            Event::ToolStarted { id, step, name }
        }
        Activity::Started { step } => Event::Started { id, step },
        Activity::ToolProgress { step, text } => Event::ToolProgress { id, step, text },
        Activity::Output {
            step,
            outcome,
            text,
            committed,
        } => {
            acknowledgment = Some(committed);
            let (outcome, duration_ms) = match outcome {
                ToolOutcome::Completed { duration_ms } => (Outcome::Completed, Some(duration_ms)),
                ToolOutcome::Failed { duration_ms } => (Outcome::Failed, Some(duration_ms)),
                ToolOutcome::Declined => (Outcome::Declined, None),
            };
            Event::Output {
                id,
                step,
                outcome,
                duration_ms,
                text,
            }
        }
    };
    (Some(event), acknowledgment)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::oneshot;

    #[test]
    fn answer_finality_and_reason_have_one_wire_mapping() {
        for (completion, partial, reason) in [
            (Completion::Complete, false, None),
            (
                Completion::TokenLimit,
                true,
                Some(IncompleteReason::TokenLimit),
            ),
            (
                Completion::ContentFilter,
                true,
                Some(IncompleteReason::ContentFilter),
            ),
            (Completion::Unspecified, true, None),
        ] {
            let events = finish(
                "turn".into(),
                Some(Ok(Answer {
                    text: "Retained".into(),
                    completion,
                    tokens: Some(17),
                    window: Some(4096),
                })),
                mpsc::channel(1).1,
                25,
            );
            assert!(matches!(events.as_slice(), [Event::Answer(reply)]
                if reply.partial == partial && reply.incomplete_reason == reason
                && reply.text == "Retained" && reply.elapsed_ms == 25
                && reply.tokens == Some(17) && reply.window == Some(4096)));
        }
    }

    #[test]
    fn failure_keeps_buffered_public_deltas_in_response_order() {
        let (tx, rx) = mpsc::channel(3);
        tx.try_send(Activity::Preview("superseded".into())).unwrap();
        tx.try_send(Activity::Update {
            text: "committed intermediate".into(),
            tokens: None,
            window: None,
        })
        .unwrap();
        tx.try_send(Activity::Preview("latest unfinished".into()))
            .unwrap();
        let events = finish("turn".into(), Some(Err("stream failed")), rx, 10);
        assert!(matches!(events.as_slice(), [
            Event::Preview { text: old, .. }, Event::Update { .. },
            Event::Preview { text: latest, .. }, Event::Failed { .. },
        ] if old == "superseded" && latest == "latest unfinished"));
    }

    #[test]
    fn successful_answer_supersedes_buffered_preview_without_becoming_stopped() {
        let (tx, rx) = mpsc::channel(1);
        tx.try_send(Activity::Preview("unfinished".into())).unwrap();
        let events = finish(
            "turn".into(),
            Some(Ok(Answer {
                text: "authoritative".into(),
                completion: Completion::Complete,
                tokens: None,
                window: None,
            })),
            rx,
            10,
        );
        assert!(matches!(events.as_slice(), [Event::Answer(reply)]
            if reply.text == "authoritative" && !reply.partial));
    }

    #[test]
    fn consumed_input_precedes_the_terminal_record_even_when_buffered() {
        for result in [
            None,
            Some(Err("failed")),
            Some(Ok(Answer {
                text: "done".into(),
                completion: Completion::Complete,
                tokens: None,
                window: None,
            })),
        ] {
            let (tx, rx) = mpsc::channel(1);
            let (committed, mut stored) = oneshot::channel();
            tx.try_send(Activity::Steered {
                request: "message".into(),
                text: "Be brief.".into(),
                committed,
            })
            .unwrap();
            let events = finish("turn".into(), result, rx, 10);
            assert!(matches!(events.as_slice(), [
                Event::Steered { id, request, text },
                terminal,
            ] if id == "turn" && request == "message" && text == "Be brief." && terminal.is_terminal()));
            assert!(matches!(
                stored.try_recv(),
                Err(oneshot::error::TryRecvError::Closed)
            ));
        }
    }

    #[test]
    fn stop_preserves_queued_results_and_discards_new_reviews() {
        let (tx, rx) = mpsc::channel(5);
        let (decision, mut pending) = oneshot::channel();
        tx.try_send(Activity::Started { step: 1 }).unwrap();
        tx.try_send(Activity::Output {
            step: 1,
            outcome: ToolOutcome::Completed { duration_ms: 318 },
            text: "done".into(),
            committed: oneshot::channel().0,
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
            request: 1,
            permission: runvil_host::plugin::PermissionRequest::new("fixture.inspect", "sample"),
            decision,
        })
        .unwrap();

        let events = finish("turn".into(), None, rx, 10);
        assert!(matches!(events.as_slice(), [
            Event::Started { step: 1, .. },
            Event::Output { step: 1, outcome: Outcome::Completed, duration_ms: Some(318), text, .. },
            Event::Preview { text: preview, .. },
            Event::Update { text: update, tokens: Some(91), window: Some(32_000), .. },
            Event::Stopped { id },
        ] if text == "done" && preview == "partial" && update == "Second step" && id == "turn"));
        assert_eq!(
            pending.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
    }

    #[test]
    fn output_progress_maps_all_tool_outcomes_and_durations() {
        let check = |outcome| {
            let (committed, _stored) = oneshot::channel();
            let (event, ack) = progress(
                "turn",
                Activity::Output {
                    step: 3,
                    outcome,
                    text: "detail".into(),
                    committed,
                },
            );
            assert!(ack.is_some());
            event
        };
        assert!(matches!(
            check(ToolOutcome::Completed { duration_ms: 42 }),
            Some(Event::Output {
                id,
                step: 3,
                outcome: Outcome::Completed,
                duration_ms: Some(42),
                text,
            }) if id == "turn" && text == "detail"
        ));
        assert!(matches!(
            check(ToolOutcome::Failed { duration_ms: 17 }),
            Some(Event::Output {
                id,
                step: 3,
                outcome: Outcome::Failed,
                duration_ms: Some(17),
                text,
            }) if id == "turn" && text == "detail"
        ));
        assert!(matches!(
            check(ToolOutcome::Declined),
            Some(Event::Output {
                id,
                step: 3,
                outcome: Outcome::Declined,
                duration_ms: None,
                text,
            }) if id == "turn" && text == "detail"
        ));
    }
}
