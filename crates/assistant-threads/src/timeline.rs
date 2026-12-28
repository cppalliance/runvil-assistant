//! Keep the current turn's public records. Each subscriber has a private
//! cursor. The inference loop bounds tool steps, and a slow window only
//! needs one copy of the latest preview instead of a queue of token deltas.

use std::sync::Arc;

use assistant_protocol::{ApprovalKey, QueuedText, Resume, TurnEvent};
use tokio::sync::watch;

const PREVIEW_LIMIT: usize = 1024 * 1024;

#[derive(Default)]
pub(super) struct Timeline {
    items: Vec<Arc<TurnEvent>>,
    preview: String,
    clipped: bool,
    tool_progress: Option<Arc<TurnEvent>>,
    progress_revision: u64,
    pub(super) approval: Option<ApprovalKey>,
    pub(super) steering: Option<QueuedText>,
    pub(super) finished_ms: Option<u32>,
}

impl Timeline {
    pub(super) fn push(&mut self, event: TurnEvent) {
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
        if event.is_terminal() {
            self.preview = String::new();
            self.approval = None;
            self.steering = None;
        } else if matches!(event, TurnEvent::Update { .. }) {
            self.preview.clear();
            self.clipped = false;
        }
        self.items.push(Arc::new(event));
    }

    pub(super) fn finished(&self) -> bool {
        self.items.last().is_some_and(|event| event.is_terminal())
    }

    pub(super) fn status(&self, id: &str) -> Resume {
        Resume {
            id: id.to_owned(),
            approval: self.approval,
            steering: self.steering.as_ref().map(|row| row.id.clone()),
            through: u32::try_from(self.items.len()).unwrap_or(u32::MAX),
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
    bytes: usize,
    progress_revision: u64,
}

impl Cursor {
    pub(super) fn snapshot(&self) -> watch::Ref<'_, Timeline> {
        self.feed.borrow()
    }

    pub(super) fn open(feed: &watch::Receiver<Timeline>, seen: usize) -> Option<Self> {
        let items = &feed.borrow().items;
        if seen > items.len() || (seen > 0 && items[seen - 1].is_terminal()) {
            return None;
        }
        Some(Self {
            feed: feed.clone(),
            seen,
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
        self.seen == snapshot.items.len() && snapshot.approval == Some(key)
    }

    // Reading the snapshot and marking it seen is atomic with respect to
    // publishers. Never hold the watch guard over an await or a socket write.
    pub(super) async fn next(&mut self, id: &str) -> Option<Arc<TurnEvent>> {
        loop {
            {
                let snapshot = self.feed.borrow_and_update();
                if let Some(event) = snapshot.items.get(self.seen) {
                    self.seen += 1;
                    if matches!(**event, TurnEvent::Update { .. }) {
                        self.bytes = 0;
                    }
                    return Some(Arc::clone(event));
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
                        id: id.to_owned(),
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

    fn preview(text: &str) -> TurnEvent {
        TurnEvent::Preview {
            id: "t".into(),
            text: text.into(),
        }
    }

    #[tokio::test]
    async fn tool_progress_is_bounded_provisional_and_does_not_move_the_replay_cursor() {
        let (tx, feed) = watch::channel(Timeline::default());
        let mut live = Cursor::open(&feed, 0).unwrap();
        tx.send_modify(|state| {
            state.push(TurnEvent::ToolStarted {
                id: "t".into(),
                step: 1,
                name: "Fixture".into(),
            });
            for text in ["old".into(), "β".repeat(10_000)] {
                state.push(TurnEvent::ToolProgress {
                    id: "t".into(),
                    step: 1,
                    text,
                });
            }
        });
        assert!(matches!(
            &*live.next("t").await.unwrap(),
            TurnEvent::ToolStarted { .. }
        ));
        assert_eq!(live.status("t").through, 1);
        let mut resumed = Cursor::open(&feed, 1).unwrap();
        for reader in [&mut live, &mut resumed] {
            assert!(
                matches!(&*reader.next("t").await.unwrap(), TurnEvent::ToolProgress { text, .. }
                if text.len() == 16 * 1024 && text.chars().all(|ch| ch == 'β'))
            );
        }
        tx.send_modify(|state| state.push(TurnEvent::Stopped { id: "t".into() }));
        let mut reloaded = Cursor::open(&feed, 1).unwrap();
        assert!(matches!(
            &*reloaded.next("t").await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert!(reloaded.next("t").await.is_none());
        assert!(feed.borrow().tool_progress.is_none());
    }

    #[tokio::test]
    async fn replay_keeps_usage_on_the_update_before_a_pending_review() {
        let (tx, feed) = watch::channel(Timeline::default());
        tx.send_modify(|state| {
            state.push(TurnEvent::Update {
                id: "t".into(),
                text: String::new(),
                tokens: Some(10_000),
                window: Some(32_000),
            });
            state.push(TurnEvent::Permission {
                id: "t".into(),
                step: 1,
                automatic: false,
                request: 1,
                action: "fixture.inspect".into(),
                target: "sample".into(),
                details: vec![],
            });
            state.approval = Some(ApprovalKey {
                step: 1,
                request: 1,
            });
        });
        let mut replay = Cursor::open(&feed, 0).unwrap();
        assert!(matches!(
            &*replay.next("t").await.unwrap(),
            TurnEvent::Update { id, text, tokens: Some(10_000), window: Some(32_000) }
                if id == "t" && text.is_empty()
        ));
        let mut resumed = Cursor::open(&feed, 1).unwrap();
        for reader in [&mut replay, &mut resumed] {
            assert!(!reader.can_decide(ApprovalKey {
                step: 1,
                request: 1
            }));
            assert!(matches!(
                &*reader.next("t").await.unwrap(),
                TurnEvent::Permission { step: 1, .. }
            ));
            assert!(reader.can_decide(ApprovalKey {
                step: 1,
                request: 1
            }));
        }
        tx.send_modify(|state| state.push(TurnEvent::Stopped { id: "t".into() }));
        assert_eq!(resumed.status("t").approval, None);
        assert!(matches!(
            &*resumed.next("t").await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert!(resumed.next("t").await.is_none());
    }

    #[tokio::test]
    async fn replay_starts_after_seen_items_and_rebuilds_only_the_current_preview() {
        let (tx, feed) = watch::channel(Timeline::default());
        let mut live = Cursor::open(&feed, 0).unwrap();
        tx.send_modify(|state| state.push(preview("α")));
        assert_eq!(live.status("t").through, 0);
        assert!(
            matches!(&*live.next("t").await.unwrap(), TurnEvent::Preview { text, .. } if text == "α")
        );
        tx.send_modify(|state| {
            state.push(TurnEvent::Update {
                id: "t".into(),
                text: "progress".into(),
                tokens: None,
                window: None,
            });
            state.push(preview("β"));
            state.push(preview(" things"));
        });
        assert!(Cursor::open(&feed, 2).is_none());
        assert_eq!(live.status("t").through, 1);
        assert!(matches!(
            &*live.next("t").await.unwrap(),
            TurnEvent::Update { .. }
        ));
        let mut resumed = Cursor::open(&feed, 1).unwrap();
        for reader in [&mut live, &mut resumed] {
            assert!(
                matches!(&*reader.next("t").await.unwrap(), TurnEvent::Preview { text, .. } if text == "β things")
            );
        }
        tx.send_modify(|state| {
            state.push(preview(" more"));
            state.push(TurnEvent::Stopped { id: "t".into() });
        });
        assert!(matches!(
            &*resumed.next("t").await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert!(resumed.next("t").await.is_none());
        assert!(Cursor::open(&feed, 2).is_none());
    }

    #[test]
    fn oversized_previews_remain_utf8_prefixes_until_the_next_response() {
        let mut timeline = Timeline::default();
        let prefix = "a".repeat(PREVIEW_LIMIT - 1);
        timeline.push(preview(&prefix));
        timeline.push(preview("β overflow"));
        timeline.push(preview("x"));
        assert_eq!(timeline.preview, prefix);

        timeline.push(TurnEvent::Update {
            id: "t".into(),
            text: "complete".into(),
            tokens: None,
            window: None,
        });
        timeline.push(preview("β"));
        assert_eq!(timeline.preview, "β");
        timeline.push(TurnEvent::Failed {
            id: "t".into(),
            message: "failed".into(),
        });
        assert_eq!(timeline.preview.capacity(), 0);
    }
}
