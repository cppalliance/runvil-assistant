use super::*;

fn input(id: &str) -> TurnInput {
    TurnInput {
        id: id.into(),
        thread: "chat".into(),
        instructions: Some(assistant_protocol::Instructions {
            path: "AGENTS.md".into(),
            text: "transient-secret".into(),
        }),
        ..TurnInput::default()
    }
}

#[tokio::test]
async fn admission_seals_once_and_never_publishes_private_or_transient_content() {
    let journal = Journal::memory();
    let mut recording = journal.admit(&input("one")).await.unwrap();
    recording.checkpoint("private-secret".into()).await.unwrap();
    recording
        .event(&TurnEvent::Preview {
            id: "one".into(),
            text: "preview-secret".into(),
        })
        .await
        .unwrap();
    recording
        .event(&TurnEvent::Stopped { id: "one".into() })
        .await
        .unwrap();
    assert!(recording.checkpoint("too late".into()).await.is_err());
    drop(recording);
    assert!(journal.admit(&input("one")).await.is_err());
    let saved = journal.turns().await.unwrap();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].count, 1);
    assert!(saved[0].terminal);
    assert!(saved[0].input.instructions.is_none());
    let history = journal.events(&saved[0]).await.unwrap();
    let public = serde_json::to_string(&history).unwrap();
    for secret in ["private-secret", "transient-secret", "preview-secret"] {
        assert!(!public.contains(secret));
    }
    let next = journal.admit(&input("two")).await.unwrap();
    assert_eq!(next.prior_checkpoint(), Some("private-secret"));
    drop(next);
    journal.close().await.unwrap();
}

#[tokio::test]
async fn reopen_settles_interrupted_work_once_without_replaying_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("journal.sqlite");
    let journal = Journal::open_or_create(path.clone()).await.unwrap();
    let mut recording = journal.admit(&input("interrupted")).await.unwrap();
    recording.checkpoint("saved-state".into()).await.unwrap();
    drop(recording);
    journal.close().await.unwrap();
    for _ in 0..2 {
        let journal = Journal::open_existing(path.clone()).await.unwrap().unwrap();
        let turns = journal.turns().await.unwrap();
        assert_eq!(turns.len(), 1);
        assert!(turns[0].terminal);
        let history = journal.events(&turns[0]).await.unwrap();
        assert_eq!(history.events.len(), 1);
        assert!(matches!(&history.events[0], TurnEvent::Failed { id, .. } if id == "interrupted"));
        assert!(journal.admit(&input("interrupted")).await.is_err());
        journal.close().await.unwrap();
    }
}

#[tokio::test]
async fn opening_missing_history_never_creates_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("missing.sqlite");
    assert!(Journal::open_existing(path.clone()).await.is_err());
    assert!(!path.exists());
}

struct LostAcknowledgment(Box<runvil_journal::StreamWriter>);
impl runvil_journal::RunWriter<runvil_journal::StreamBatch, runvil_journal::Receipt>
    for LostAcknowledgment
{
    fn id(&self) -> RunId {
        self.0.id()
    }
    fn commit(
        &mut self,
        batch: &runvil_journal::StreamBatch,
    ) -> runvil_journal::Result<runvil_journal::Receipt> {
        self.0.commit(batch)?;
        Err(runvil_journal::Error::CommitUnknown {
            run: Some(self.0.id()),
            source: Box::new(io::Error::other("lost acknowledgment")),
        })
    }
}

#[test]
fn uncertain_commit_reconciles_receipt_for_open_and_sealed_runs() {
    for terminal in [false, true] {
        let backend = MemoryJournal::new();
        let runvil_journal::Admission::New(writer) = backend
            .admit(&"chat".parse().unwrap(), &"one".parse().unwrap(), "input")
            .unwrap()
        else {
            panic!("new run")
        };
        let run = writer.id();
        let batch =
            recording::batch(&Record::Checkpoint, Some("private".into()), terminal).unwrap();
        let (writer, result) =
            recording::commit(&backend, Box::new(LostAcknowledgment(writer)), &batch);
        assert!(result.is_ok());
        assert_eq!(writer.is_some(), !terminal);
        assert!(backend.receipt(run, &batch.id).unwrap().is_some());
        assert_eq!(
            backend
                .reader(&"chat".parse().unwrap())
                .unwrap()
                .read(None, NonZeroU32::new(64).unwrap())
                .unwrap()
                .facts
                .len(),
            1
        );
    }
}

#[tokio::test]
async fn closing_with_a_live_recording_refuses_directory_removal() {
    let journal = Journal::memory();
    let recording = journal.admit(&input("live")).await.unwrap();
    assert!(journal.close().await.is_err());
    drop(recording);
}

struct UncommittedAcknowledgment(Box<runvil_journal::StreamWriter>);
impl runvil_journal::RunWriter<runvil_journal::StreamBatch, runvil_journal::Receipt>
    for UncommittedAcknowledgment
{
    fn id(&self) -> RunId {
        self.0.id()
    }
    fn commit(
        &mut self,
        _: &runvil_journal::StreamBatch,
    ) -> runvil_journal::Result<runvil_journal::Receipt> {
        Err(runvil_journal::Error::CommitUnknown {
            run: Some(self.0.id()),
            source: Box::new(io::Error::other("uncertain before commit")),
        })
    }
}

#[test]
fn uncertain_commit_without_receipt_releases_writer_and_fails_closed() {
    let backend = MemoryJournal::new();
    let runvil_journal::Admission::New(writer) = backend
        .admit(&"chat".parse().unwrap(), &"one".parse().unwrap(), "input")
        .unwrap()
    else {
        panic!("new run")
    };
    let run = writer.id();
    let batch = recording::batch(&Record::Checkpoint, None, false).unwrap();
    let (writer, result) = recording::commit(
        &backend,
        Box::new(UncommittedAcknowledgment(writer)),
        &batch,
    );
    assert!(writer.is_none());
    assert!(result.is_err());
    assert!(backend.receipt(run, &batch.id).unwrap().is_none());
    assert!(backend.resume(run).is_ok());
}

struct BlockedWriter {
    inner: Box<runvil_journal::StreamWriter>,
    entered: Option<tokio::sync::oneshot::Sender<()>>,
    release: std::sync::mpsc::Receiver<()>,
}
impl runvil_journal::RunWriter<runvil_journal::StreamBatch, runvil_journal::Receipt>
    for BlockedWriter
{
    fn id(&self) -> RunId {
        self.inner.id()
    }
    fn commit(
        &mut self,
        batch: &runvil_journal::StreamBatch,
    ) -> runvil_journal::Result<runvil_journal::Receipt> {
        self.entered.take().unwrap().send(()).unwrap();
        self.release.recv().unwrap();
        self.inner.commit(batch)
    }
}

#[tokio::test]
async fn cancelled_checkpoint_close_waits_for_dispatched_storage() {
    let journal = Journal::memory();
    let mut recording = journal.admit(&input("cancelled")).await.unwrap();
    let (entered, notified) = tokio::sync::oneshot::channel();
    let (release, blocked) = std::sync::mpsc::channel();
    recording.writer = Some(Box::new(BlockedWriter {
        inner: recording.writer.take().unwrap(),
        entered: Some(entered),
        release: blocked,
    }));
    let mut checkpoint = Box::pin(recording.checkpoint("checkpoint".into()));
    tokio::select! {
        result = &mut checkpoint => panic!("completed before release: {result:?}"),
        result = notified => result.unwrap(),
    }
    drop(checkpoint);
    assert!(recording.writer.is_none());
    drop(recording);
    let mut closing = tokio::spawn(journal.close());
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(50), &mut closing)
            .await
            .is_err()
    );
    release.send(()).unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), closing)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}
