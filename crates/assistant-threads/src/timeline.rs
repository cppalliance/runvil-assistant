//! Keep the current turn's public records. Each subscriber has a private
//! cursor. The inference loop bounds tool steps, and a slow window only
//! needs one copy of the latest preview instead of a queue of token deltas.

use assistant_journal::{Journal, READ_STORAGE, Replay};
use std::collections::VecDeque;
use std::sync::Arc;

use assistant_protocol::{ApprovalKey, QueuedText, Resume, TurnEvent};
use tokio::sync::watch;

const PREVIEW_LIMIT: usize = 1024 * 1024;

#[derive(Default)]
pub(super) struct Timeline {
    through: u32,
    ended: bool,
    pub(super) failure: Option<&'static str>,
    preview: String,
    clipped: bool,
    tool_progress: Option<Arc<TurnEvent>>,
    progress_revision: u64,
    approval: Option<ApprovalKey>,
    turn_approval: Option<ApprovalKey>,
    tool_may_have_run: bool,
    pub(super) steering: Option<QueuedText>,
    pub(super) finished_ms: Option<u32>,
}

impl Timeline {
    pub(super) fn restored(through: u32, elapsed_ms: u32) -> Self {
        Self {
            through,
            ended: true,
            finished_ms: Some(elapsed_ms),
            ..Self::default()
        }
    }
    pub(super) fn push(&mut self, event: TurnEvent) {
        // ToolStarted records intent before review; it cannot establish an
        // effect. An approved start or a non-declined result can.
        if matches!(
            event,
            TurnEvent::Started { .. }
                | TurnEvent::Output {
                    outcome: assistant_protocol::Outcome::Completed
                        | assistant_protocol::Outcome::Failed,
                    ..
                }
        ) {
            self.tool_may_have_run = true;
        }
        if let TurnEvent::ToolProgress { id, step, mut text } = event {
            text.truncate(text.floor_char_boundary(16 * 1024));
            self.tool_progress = Some(Arc::new(TurnEvent::ToolProgress { id, step, text }));
            self.progress_revision += 1;
            return;
        }
        if event.is_terminal() || matches!(event, TurnEvent::Output { .. }) {
            self.tool_progress = None;
        }
        if let TurnEvent::Preview { text, .. } = event {
            // Keep a valid prefix even when a single delta crosses the cap.
            if !self.clipped {
                let end = text.floor_char_boundary(PREVIEW_LIMIT - self.preview.len());
                self.preview.push_str(&text[..end]);
                self.clipped = end < text.len();
            }
            return;
        }
        if let TurnEvent::Permission {
            step,
            request,
            automatic,
            ..
        } = &event
        {
            self.approval = (!*automatic).then_some(ApprovalKey {
                step: *step,
                request: *request,
            });
        } else if matches!(event, TurnEvent::PermissionResolved { .. }) {
            self.approval = None;
        } else if let TurnEvent::ApprovalsForTurn { step, request, .. } = &event {
            self.turn_approval = Some(ApprovalKey {
                step: *step,
                request: *request,
            });
        } else if event.is_terminal() {
            self.preview = String::new();
            self.approval = None;
            self.steering = None;
        } else if matches!(
            event,
            TurnEvent::Update { .. } | TurnEvent::InterruptedAnswer { .. }
        ) {
            self.preview.clear();
            self.clipped = false;
        }
        self.ended = event.is_terminal();
        debug_assert!(!event.is_provisional());
        self.through += 1;
    }

    pub(super) fn finished(&self) -> bool {
        self.ended || self.failure.is_some()
    }

    pub(super) fn interrupted_answer(&self, id: &str) -> Option<TurnEvent> {
        (!self.preview.trim().is_empty()).then(|| TurnEvent::InterruptedAnswer {
            id: id.to_owned(),
            text: self.preview.clone(),
            truncated: self.clipped,
        })
    }

    pub(super) fn explain_failure(&self, event: &mut TurnEvent) {
        if self.tool_may_have_run
            && let TurnEvent::Failed { message, .. } = event
        {
            message.push_str(" Tools may already have run. Review the activity before retrying; a retry can repeat their effects.");
        }
    }

    pub(super) fn status(&self, id: &str) -> Resume {
        Resume {
            id: id.to_owned(),
            approval: self.approval,
            approvals_for_turn: self.turn_approval.is_some() && !self.finished(),
            steering: self.steering.as_ref().map(|row| row.id.clone()),
            through: self.through,
        }
    }

    // A queue edit can reuse the original id. A reload must only lock the
    // admitted text, even if another row carries identical words.
    pub(super) fn restored_steering(&self, queue: &[QueuedText]) -> Option<String> {
        let admitted = self.steering.as_ref()?;
        queue.contains(admitted).then(|| admitted.id.clone())
    }
}

pub(super) struct Cursor {
    feed: watch::Receiver<Timeline>,
    seen: usize,
    scanned: usize,
    reader: std::sync::Weak<Journal>,
    replay: Replay,
    buffered: VecDeque<Arc<TurnEvent>>,
    failed: bool,
    bytes: usize,
    progress_revision: u64,
}

impl Cursor {
    pub(super) fn snapshot(&self) -> watch::Ref<'_, Timeline> {
        self.feed.borrow()
    }

    pub(super) fn open(
        feed: &watch::Receiver<Timeline>,
        seen: usize,
        reader: std::sync::Weak<Journal>,
        replay: Replay,
    ) -> Option<Self> {
        let snapshot = feed.borrow();
        if seen > snapshot.through as usize
            || (seen > 0 && seen == snapshot.through as usize && snapshot.finished())
        {
            return None;
        }
        Some(Self {
            feed: feed.clone(),
            seen,
            scanned: 0,
            reader,
            replay,
            buffered: VecDeque::new(),
            failed: false,
            bytes: 0,
            progress_revision: 0,
        })
    }

    pub(super) fn status(&self, id: &str) -> Resume {
        self.snapshot().status(id)
    }

    pub(super) fn can_decide(&self, key: ApprovalKey) -> bool {
        // A pending review is the last item until it is answered. A reader
        // still catching up must see the operation before answering it.
        let snapshot = self.feed.borrow();
        self.seen == snapshot.through as usize && snapshot.approval == Some(key)
    }

    // Reading the snapshot and marking it seen is atomic with respect to
    // publishers. Never hold the watch guard over an await or a socket write.
    pub(super) async fn next(&mut self, id: &str) -> Option<Arc<TurnEvent>> {
        loop {
            if self.failed {
                return None;
            }
            if let Some(event) = self.buffered.pop_front() {
                self.seen += 1;
                if matches!(*event, TurnEvent::Update { .. }) {
                    self.bytes = 0;
                }
                return Some(event);
            }
            if self.seen < self.feed.borrow().through as usize {
                let reader = self.reader.upgrade()?;
                let read = match reader.read(&self.replay).await {
                    Ok(page) => {
                        for event in page.events {
                            self.scanned += 1;
                            if self.scanned > self.seen {
                                self.buffered.push_back(Arc::new(event));
                            }
                        }
                        self.replay = page.next;
                        if page.advanced || !self.buffered.is_empty() {
                            Ok(())
                        } else {
                            Err(READ_STORAGE)
                        }
                    }
                    Err(error) => Err(error),
                };
                if let Err(error) = read {
                    self.failed = true;
                    return Some(Arc::new(TurnEvent::Failed {
                        id: id.into(),
                        message: error.into(),
                    }));
                }
                continue;
            }
            {
                let snapshot = self.feed.borrow_and_update();
                if let Some(message) = snapshot.failure {
                    self.failed = true;
                    return Some(Arc::new(TurnEvent::Failed {
                        id: id.into(),
                        message: message.into(),
                    }));
                }
                if snapshot.finished() {
                    return None;
                }
                if self.progress_revision != snapshot.progress_revision {
                    self.progress_revision = snapshot.progress_revision;
                    if let Some(progress) = &snapshot.tool_progress {
                        return Some(Arc::clone(progress));
                    }
                }
                if self.bytes < snapshot.preview.len() {
                    let text = snapshot.preview[self.bytes..].to_owned();
                    self.bytes = snapshot.preview.len();
                    return Some(Arc::new(TurnEvent::Preview {
                        id: id.into(),
                        text,
                    }));
                }
            }
            self.feed.changed().await.ok()?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Recording, publish_event};
    use assistant_protocol::TurnInput;
    struct Fixture {
        journal: Arc<Journal>,
        recording: Recording,
        tx: watch::Sender<Timeline>,
        feed: watch::Receiver<Timeline>,
        replay: Replay,
    }
    impl Fixture {
        async fn new() -> Self {
            let journal = Arc::new(Journal::memory());
            let recording = journal
                .admit(&TurnInput {
                    id: "turn".into(),
                    ..TurnInput::default()
                })
                .await
                .unwrap();
            let replay = recording.replay();
            let (tx, feed) = watch::channel(Timeline::default());
            Self {
                journal,
                recording,
                tx,
                feed,
                replay,
            }
        }
        fn cursor(&self, seen: usize) -> Option<Cursor> {
            Cursor::open(
                &self.feed,
                seen,
                Arc::downgrade(&self.journal),
                self.replay.clone(),
            )
        }
        async fn publish(&mut self, event: TurnEvent) {
            publish_event(&mut self.recording, &self.tx, None, event)
                .await
                .unwrap();
        }
    }
    fn preview(text: &str) -> TurnEvent {
        TurnEvent::Preview {
            id: "t".into(),
            text: text.into(),
        }
    }
    fn update(text: &str) -> TurnEvent {
        TurnEvent::Update {
            id: "t".into(),
            text: text.into(),
            tokens: Some(10_000),
            window: Some(32_000),
        }
    }
    #[tokio::test]
    async fn failure_retains_only_latest_public_preview_for_live_and_cold_replay() {
        let mut f = Fixture::new().await;
        let mut live = f.cursor(0).unwrap();
        f.publish(preview("superseded")).await;
        f.publish(update("authoritative intermediate")).await;
        f.publish(preview("Unfinished **answer α")).await;
        f.publish(TurnEvent::Failed {
            id: "turn".into(),
            message: "Provider failed.".into(),
        })
        .await;
        let mut events = Vec::new();
        while let Some(event) = live.next("turn").await {
            events.push(event);
        }
        assert!(matches!(events.as_slice(), [first, interrupted, last]
            if matches!(&**first, TurnEvent::Update { .. })
            && matches!(&**interrupted, TurnEvent::InterruptedAnswer { text, truncated: false, .. } if text == "Unfinished **answer α")
            && matches!(&**last, TurnEvent::Failed { message, .. } if message == "Provider failed.")));
        let mut resumed = f.cursor(1).unwrap();
        assert!(matches!(
            &*resumed.next("turn").await.unwrap(),
            TurnEvent::InterruptedAnswer { .. }
        ));
        assert!(matches!(
            &*resumed.next("turn").await.unwrap(),
            TurnEvent::Failed { .. }
        ));
        let saved = f.journal.turns().await.unwrap().remove(0);
        let cold = f.journal.events(&saved).await.unwrap();
        assert_eq!(cold.events.len(), 3);
        assert!(
            matches!(&cold.events[1], TurnEvent::InterruptedAnswer { text, .. } if text == "Unfinished **answer α")
        );
        assert_eq!(f.tx.borrow().preview, "");
    }

    #[test]
    fn interrupted_preview_is_bounded_and_whitespace_is_not_an_answer() {
        let mut timeline = Timeline::default();
        timeline.push(preview(" \n\t"));
        assert!(timeline.interrupted_answer("turn").is_none());
        timeline.push(update("done"));
        let prefix = "α".repeat(PREVIEW_LIMIT / 2);
        timeline.push(preview(&prefix));
        timeline.push(preview("β"));
        assert!(matches!(timeline.interrupted_answer("turn"),
            Some(TurnEvent::InterruptedAnswer { id, text, truncated: true }) if id == "turn" && text == prefix));
        timeline.push(update("done"));
        assert!(timeline.interrupted_answer("turn").is_none());
    }

    #[tokio::test]
    async fn stop_retains_only_the_latest_received_text_without_a_model_checkpoint() {
        for latest in ["", " \n\t", "latest public prefix"] {
            let mut f = Fixture::new().await;
            f.publish(preview("superseded preview")).await;
            f.publish(update("committed intermediate")).await;
            f.publish(preview(latest)).await;
            f.publish(TurnEvent::Stopped { id: "turn".into() }).await;
            let saved = f.journal.turns().await.unwrap().remove(0);
            let events = f.journal.events(&saved).await.unwrap().events;
            assert!(matches!(events.first(), Some(TurnEvent::Update { .. })));
            assert!(matches!(events.last(), Some(TurnEvent::Stopped { id }) if id == "turn"));
            if latest.trim().is_empty() {
                assert_eq!(events.len(), 2);
            } else {
                assert_eq!(events.len(), 3);
                assert!(
                    matches!(&events[1], TurnEvent::InterruptedAnswer { text, truncated: false, .. } if text == latest)
                );
                let mut resumed = f.cursor(1).unwrap();
                assert!(matches!(
                    &*resumed.next("turn").await.unwrap(),
                    TurnEvent::InterruptedAnswer { .. }
                ));
                assert!(matches!(
                    &*resumed.next("turn").await.unwrap(),
                    TurnEvent::Stopped { .. }
                ));
                assert!(resumed.next("turn").await.is_none());
            }
            let next = f
                .journal
                .admit(&TurnInput {
                    id: "next".into(),
                    ..TurnInput::default()
                })
                .await
                .unwrap();
            assert_eq!(next.prior_checkpoint(), None);
        }
    }

    #[tokio::test]
    async fn interrupted_display_does_not_replace_an_already_committed_checkpoint() {
        let mut f = Fixture::new().await;
        let mut chat = assistant_chat::Conversation::default();
        chat.restore_checkpoint(
            &serde_json::json!({
                "history": [
                    {"role":"user","blocks":[{"type":"text","text":"Question"}]},
                    {"role":"assistant","blocks":[{"type":"text","text":"Already committed"}]}
                ], "replay_model":null
            })
            .to_string(),
        )
        .unwrap();
        let saved = chat.checkpoint().unwrap();
        f.publish(preview("Already committed")).await;
        // A checkpoint may commit before its acknowledgment is lost. Display
        // recovery must neither claim absence from context nor replace it.
        f.recording.checkpoint(saved.clone()).await.unwrap();
        f.publish(TurnEvent::Failed {
            id: "turn".into(),
            message: "Checkpoint acknowledgment lost.".into(),
        })
        .await;
        let next = f
            .journal
            .admit(&TurnInput {
                id: "next".into(),
                ..TurnInput::default()
            })
            .await
            .unwrap();
        assert_eq!(next.prior_checkpoint(), Some(saved.as_str()));
        let first = f.journal.turns().await.unwrap().remove(0);
        assert!(
            matches!(f.journal.events(&first).await.unwrap().events.as_slice(), [
            TurnEvent::InterruptedAnswer { text, .. }, TurnEvent::Failed { .. }
        ] if text == "Already committed")
        );
    }
    #[tokio::test]
    async fn recovery_guidance_tracks_execution_and_survives_replay() {
        use assistant_protocol::Outcome;

        for (outcome, ran) in [
            (None, false),
            (Some(Outcome::Declined), false),
            (Some(Outcome::Completed), true),
            (Some(Outcome::Failed), true),
        ] {
            let mut f = Fixture::new().await;
            // Invocation intent alone is not evidence of an effect.
            f.publish(TurnEvent::ToolStarted {
                id: "turn".into(),
                step: 1,
                name: "Fixture".into(),
            })
            .await;
            if let Some(outcome) = outcome {
                f.publish(TurnEvent::Output {
                    id: "turn".into(),
                    step: 1,
                    outcome,
                    text: "tool result".into(),
                    duration_ms: None,
                })
                .await;
            }
            let through = f.feed.borrow().through as usize;
            let mut live = f.cursor(through).unwrap();
            f.publish(TurnEvent::Failed {
                id: "turn".into(),
                message: "The provider denied access.".into(),
            })
            .await;
            let event = live.next("turn").await.unwrap();
            let TurnEvent::Failed { message, .. } = &*event else {
                panic!("expected failure");
            };
            assert!(message.starts_with("The provider denied access."));
            assert_eq!(message.contains("a retry can repeat their effects"), ran);
            if !ran {
                assert_eq!(message, "The provider denied access.");
            }
            let mut resumed = f.cursor(through).unwrap();
            assert!(
                matches!(&*resumed.next("turn").await.unwrap(), TurnEvent::Failed { id, message: replayed } if id == "turn" && replayed == message)
            );
            let saved = f.journal.turns().await.unwrap().pop().unwrap();
            assert!(
                matches!(f.journal.events(&saved).await.unwrap().events.last(), Some(TurnEvent::Failed { id, message: stored }) if id == "turn" && stored == message)
            );
        }
    }

    #[test]
    fn denied_followup_limit_does_not_claim_tool_effects() {
        let mut timeline = Timeline::default();
        timeline.push(TurnEvent::Output {
            id: "turn".into(),
            step: 1,
            outcome: assistant_protocol::Outcome::Declined,
            text: "denied".into(),
            duration_ms: None,
        });
        let diagnosis = "The next model request is estimated to exceed the input limit.";
        let mut failure = TurnEvent::Failed {
            id: "turn".into(),
            message: diagnosis.into(),
        };
        timeline.explain_failure(&mut failure);
        assert!(matches!(failure, TurnEvent::Failed { message, .. } if message == diagnosis));
    }

    #[test]
    fn approved_start_warns_on_failure_but_never_changes_cancellation() {
        let mut timeline = Timeline::default();
        let mut failure = TurnEvent::Failed {
            id: "turn".into(),
            message: "Provider failed.".into(),
        };
        timeline.explain_failure(&mut failure);
        assert!(
            matches!(&failure, TurnEvent::Failed { message, .. } if message == "Provider failed.")
        );
        timeline.push(TurnEvent::Started {
            id: "turn".into(),
            step: 1,
        });
        timeline.explain_failure(&mut failure);
        assert!(
            matches!(failure, TurnEvent::Failed { message, .. } if message.contains("a retry can repeat their effects"))
        );
        let mut stopped = TurnEvent::Stopped { id: "turn".into() };
        timeline.explain_failure(&mut stopped);
        assert!(matches!(stopped, TurnEvent::Stopped { id } if id == "turn"));
    }

    #[tokio::test]
    async fn replay_skips_multiple_pages_and_metadata_before_new_events() {
        let mut f = Fixture::new().await;
        for _ in 0..130 {
            f.publish(update("old")).await;
        }
        for _ in 0..70 {
            f.recording.checkpoint("fixture".into()).await.unwrap();
        }
        let mut resumed = f.cursor(130).unwrap();
        f.publish(update("new")).await;
        assert!(
            matches!(&*resumed.next("t").await.unwrap(), TurnEvent::Update { text, tokens:Some(10_000), window:Some(32_000), .. } if text == "new")
        );
        f.publish(TurnEvent::Stopped { id: "t".into() }).await;
        assert!(matches!(
            &*resumed.next("t").await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert!(resumed.next("t").await.is_none());
    }
    #[tokio::test]
    async fn provisional_text_is_bounded_and_replayed_without_advancing_records() {
        let mut f = Fixture::new().await;
        f.publish(preview("α")).await;
        let mut live = f.cursor(0).unwrap();
        assert!(matches!(&*live.next("t").await.unwrap(),TurnEvent::Preview{text,..} if text=="α"));
        f.publish(update("ready")).await;
        f.publish(preview("β next")).await;
        f.publish(TurnEvent::ToolProgress {
            id: "t".into(),
            step: 1,
            text: "β".repeat(10_000),
        })
        .await;
        assert_eq!(live.status("t").through, 1);
        assert!(matches!(
            &*live.next("t").await.unwrap(),
            TurnEvent::Update { .. }
        ));
        let mut resumed = f.cursor(1).unwrap();
        for reader in [&mut live, &mut resumed] {
            assert!(
                matches!(&*reader.next("t").await.unwrap(),TurnEvent::ToolProgress{text,..} if text.len()==16*1024)
            );
            assert!(
                matches!(&*reader.next("t").await.unwrap(),TurnEvent::Preview{text,..} if text=="β next")
            );
        }
        f.publish(TurnEvent::Stopped { id: "t".into() }).await;
        assert!(matches!(
            &*resumed.next("t").await.unwrap(),
            TurnEvent::InterruptedAnswer { text, truncated: false, .. } if text == "β next"
        ));
        assert!(matches!(
            &*resumed.next("t").await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert!(f.cursor(3).is_none());
        assert!(f.feed.borrow().tool_progress.is_none());
    }
    #[test]
    fn oversized_previews_remain_utf8_prefixes_until_the_next_response() {
        let mut timeline = Timeline::default();
        let prefix = "a".repeat(PREVIEW_LIMIT - 1);
        timeline.push(preview(&prefix));
        timeline.push(preview("β overflow"));
        timeline.push(preview("x"));
        assert_eq!(timeline.preview, prefix);
        timeline.push(update("complete"));
        timeline.push(preview("β"));
        assert_eq!(timeline.preview, "β");
        timeline.push(TurnEvent::Stopped { id: "t".into() });
        assert_eq!(timeline.preview.capacity(), 0);
    }
    #[test]
    fn approval_updates_atomically_with_through_on_permission_events() {
        let mut timeline = Timeline::default();
        assert_eq!((timeline.through, timeline.approval), (0, None));
        timeline.push(TurnEvent::Permission {
            id: "t".into(),
            step: 1,
            request: 2,
            action: "fixture.write".into(),
            target: "sample".into(),
            details: Vec::new(),
            automatic: false,
        });
        assert_eq!(timeline.through, 1);
        assert_eq!(
            timeline.approval,
            Some(ApprovalKey {
                step: 1,
                request: 2,
            })
        );
        let status = timeline.status("t");
        assert_eq!(
            (status.through, status.approval),
            (
                1,
                Some(ApprovalKey {
                    step: 1,
                    request: 2,
                })
            )
        );
        timeline.push(TurnEvent::PermissionResolved {
            id: "t".into(),
            step: 1,
            request: 2,
            approved: true,
        });
        assert_eq!((timeline.through, timeline.approval), (2, None));
        timeline.push(TurnEvent::Permission {
            id: "t".into(),
            step: 2,
            request: 1,
            action: "fixture.write".into(),
            target: "sample".into(),
            details: Vec::new(),
            automatic: true,
        });
        assert_eq!((timeline.through, timeline.approval), (3, None));
    }
}
