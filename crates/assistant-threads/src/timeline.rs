//! Keep the current turn's public records. Each subscriber has a private
//! cursor. The inference loop bounds tool steps, and a slow window only
//! needs one copy of the latest preview instead of a queue of token deltas.

use super::journal::{Record, STREAM};
use runvil_journal::{Journal, RunId};
use std::collections::VecDeque;
use std::num::NonZeroU32;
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
    pub(super) approval: Option<ApprovalKey>,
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
        self.ended = event.is_terminal();
        self.through += 1;
    }

    pub(super) fn finished(&self) -> bool {
        self.ended || self.failure.is_some()
    }

    pub(super) fn status(&self, id: &str) -> Resume {
        Resume {
            id: id.to_owned(),
            approval: self.approval,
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
    run: RunId,
    after: Option<runvil_journal::Cursor>,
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
        run: RunId,
        base: runvil_journal::Cursor,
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
            run,
            after: Some(base),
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
                let page = reader
                    .read(
                        STREAM.parse().expect("fixed stream"),
                        self.after.clone(),
                        NonZeroU32::new(64).expect("nonzero page"),
                    )
                    .await;
                let loaded = match page {
                    Ok(page) => {
                        let mut valid = true;
                        for fact in page.facts {
                            if fact.run != self.run {
                                break;
                            }
                            match serde_json::from_str::<Record>(&fact.value) {
                                Ok(Record::Event(event)) => {
                                    self.scanned += 1;
                                    if self.scanned > self.seen {
                                        self.buffered.push_back(Arc::new(event));
                                    }
                                }
                                Ok(_) => (),
                                Err(_) => {
                                    valid = false;
                                    break;
                                }
                            }
                        }
                        let advanced = self.after.as_ref() != Some(&page.next);
                        self.after = Some(page.next);
                        valid && (advanced || !self.buffered.is_empty())
                    }
                    Err(_) => false,
                };
                if !loaded {
                    self.failed = true;
                    return Some(Arc::new(TurnEvent::Failed {
                        id: id.into(),
                        message: "Could not read the saved conversation. Reopen the chat to retry."
                            .into(),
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
    use crate::{
        journal::{self, Recording},
        publish_event,
    };
    use assistant_protocol::TurnInput;
    use runvil_journal::Begin;
    struct Fixture {
        journal: Arc<Journal>,
        recording: Recording,
        tx: watch::Sender<Timeline>,
        feed: watch::Receiver<Timeline>,
        base: runvil_journal::Cursor,
        run: RunId,
    }
    impl Fixture {
        async fn new() -> Self {
            let journal = Arc::new(Journal::memory().await.unwrap());
            journal::initialize(&journal).await.unwrap();
            let Begin::New(writer) = journal
                .begin(STREAM.parse().unwrap(), "turn".parse().unwrap(), "input")
                .await
                .unwrap()
            else {
                panic!("new run")
            };
            let run = writer.run();
            let mut recording = Recording {
                writer,
                journal: Arc::clone(&journal),
            };
            let base = recording
                .append(&Record::Input(TurnInput::default()), None, None)
                .await
                .unwrap();
            let (tx, feed) = watch::channel(Timeline::default());
            Self {
                journal,
                recording,
                tx,
                feed,
                base,
                run,
            }
        }
        fn cursor(&self, seen: usize) -> Option<Cursor> {
            Cursor::open(
                &self.feed,
                seen,
                Arc::downgrade(&self.journal),
                self.run,
                self.base.clone(),
            )
        }
        async fn publish(&mut self, event: TurnEvent) {
            let terminal = event.is_terminal().then_some(0);
            publish_event(&mut self.recording, &self.tx, event, terminal)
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
    async fn replay_skips_multiple_pages_and_metadata_before_new_events() {
        let mut f = Fixture::new().await;
        for _ in 0..130 {
            f.publish(update("old")).await;
        }
        for _ in 0..70 {
            f.recording
                .append(&Record::Checkpoint, None, None)
                .await
                .unwrap();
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
            TurnEvent::Stopped { .. }
        ));
        assert!(f.cursor(2).is_none());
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
}
