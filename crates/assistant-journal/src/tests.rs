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
async fn captured_chat_guidance_survives_completed_and_failed_turns_without_project_instructions() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("journal.sqlite");
    let exact = "  Keep this captured guidance.\r\n用中文。\n";
    let journal = Journal::open_or_create(path.clone()).await.unwrap();
    for (id, event) in [
        (
            "complete",
            serde_json::json!({"kind":"answer","id":"complete","text":"Done",
            "partial":false,"elapsedMs":1,"tokens":null,"window":null}),
        ),
        (
            "failed",
            serde_json::json!({"kind":"failed","id":"failed","message":"Inference failed."}),
        ),
    ] {
        let mut request = input(id);
        request.chat_instructions = Some(exact.into());
        let mut recording = journal.admit(&request).await.unwrap();
        recording
            .event(&serde_json::from_value(event).unwrap())
            .await
            .unwrap();
    }
    journal.close().await.unwrap();
    let journal = Journal::open_existing(path).await.unwrap().unwrap();
    let turns = journal.turns().await.unwrap();
    assert_eq!(turns.len(), 2);
    for saved in turns {
        assert_eq!(saved.input.chat_instructions.as_deref(), Some(exact));
        assert!(saved.input.instructions.is_none());
        assert!(saved.terminal);
        assert_eq!(journal.events(&saved).await.unwrap().events.len(), 1);
    }
    journal.close().await.unwrap();
}

#[tokio::test]
async fn incomplete_reason_and_older_omission_survive_journal_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("journal.sqlite");
    let journal = Journal::open_or_create(path.clone()).await.unwrap();
    for (id, reason) in [
        ("limited", Some("tokenLimit")),
        ("filtered", Some("contentFilter")),
        ("old", None),
    ] {
        let mut recording = journal.admit(&input(id)).await.unwrap();
        let mut event = serde_json::json!({"kind":"answer", "id":id, "text":"Retained", "partial":true, "elapsedMs":17, "tokens":null, "window":null});
        if let Some(reason) = reason {
            event["incompleteReason"] = reason.into();
            recording
                .event(&serde_json::from_value(event).unwrap())
                .await
                .unwrap();
        } else {
            // Write the actual older event shape through the public journal API.
            let mut batch = runvil_journal::StreamBatch::new(
                "old-answer".parse().unwrap(),
                serde_json::json!({"record":"Event", "value":event}).to_string(),
            );
            batch.terminal = Some("closed".into());
            recording.writer.take().unwrap().commit(&batch).unwrap();
        }
    }
    journal.close().await.unwrap();
    let journal = Journal::open_existing(path).await.unwrap().unwrap();
    let turns = journal.turns().await.unwrap();
    assert_eq!(turns.len(), 3);
    for saved in turns {
        let history = journal.events(&saved).await.unwrap();
        let [TurnEvent::Answer(reply)] = history.events.as_slice() else {
            panic!("one committed answer")
        };
        assert!(reply.partial);
        assert_eq!(reply.text, "Retained");
        assert_eq!(reply.elapsed_ms, 17);
        let expected = match saved.input.id.as_str() {
            "limited" => Some(assistant_protocol::IncompleteReason::TokenLimit),
            "filtered" => Some(assistant_protocol::IncompleteReason::ContentFilter),
            "old" => None,
            _ => panic!("unexpected saved turn"),
        };
        assert_eq!(reply.incomplete_reason, expected);
    }
    journal.close().await.unwrap();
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
    assert!(recording.writer.is_none());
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

#[tokio::test]
async fn submission_presence_includes_reserved_unrecorded_and_terminal_input_without_mutation() {
    let backend = MemoryJournal::new();
    let runvil_journal::Admission::New(writer) = backend
        .admit(
            &STREAM.parse().unwrap(),
            &"reserved".parse().unwrap(),
            "input",
        )
        .unwrap()
    else {
        panic!("new run")
    };
    drop(writer);
    let journal = Journal::from_backend(backend);
    assert!(journal.contains_submission("reserved").await.unwrap());
    assert!(!journal.contains_submission("absent").await.unwrap());
    assert!(journal.turns().await.unwrap().is_empty());
    assert_eq!(
        journal
            .backend
            .unfinished(&STREAM.parse().unwrap())
            .unwrap()
            .len(),
        1
    );
    for invalid in ["", "  ", INITIALIZATION] {
        assert_eq!(
            journal.contains_submission(invalid).await.err(),
            Some("Invalid request identifier.")
        );
    }
    journal.close().await.unwrap();

    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("journal.sqlite");
    let journal = Journal::open_or_create(path.clone()).await.unwrap();
    let mut recording = journal.admit(&input("one")).await.unwrap();
    assert!(journal.contains_submission("one").await.unwrap());
    recording
        .event(&TurnEvent::Stopped { id: "one".into() })
        .await
        .unwrap();
    drop(recording);
    assert!(journal.contains_submission("one").await.unwrap());
    journal.close().await.unwrap();
    let journal = Journal::open_existing(path).await.unwrap().unwrap();
    assert!(journal.contains_submission("one").await.unwrap());
    assert!(!journal.contains_submission("two").await.unwrap());
    assert_eq!(journal.turns().await.unwrap()[0].count, 1);
    journal.close().await.unwrap();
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

#[tokio::test]
async fn open_or_create_settles_interrupted_turns_before_admit() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("journal.sqlite");
    let journal = Journal::open_or_create(path.clone()).await.unwrap();
    let mut recording = journal.admit(&input("interrupted")).await.unwrap();
    recording.checkpoint("saved-state".into()).await.unwrap();
    drop(recording);
    journal.close().await.unwrap();

    let reopened = Journal::open_or_create(path.clone()).await.unwrap();
    let turns = reopened.turns().await.unwrap();
    assert_eq!(turns.len(), 1);
    assert!(turns[0].terminal);
    assert_eq!(turns[0].count, 1);
    let history = reopened.events(&turns[0]).await.unwrap();
    assert_eq!(history.events.len(), 1);
    assert!(matches!(&history.events[0], TurnEvent::Failed { id, .. } if id == "interrupted"));
    reopened.close().await.unwrap();
}

struct BlockingAdmitJournal {
    inner: MemoryJournal,
    target: String,
    gate: std::sync::Mutex<
        Option<(
            tokio::sync::oneshot::Sender<()>,
            std::sync::mpsc::Receiver<()>,
        )>,
    >,
}

impl BlockingAdmitJournal {
    fn new(
        target: &str,
        entered: tokio::sync::oneshot::Sender<()>,
        release: std::sync::mpsc::Receiver<()>,
    ) -> Self {
        Self {
            inner: MemoryJournal::new(),
            target: target.into(),
            gate: std::sync::Mutex::new(Some((entered, release))),
        }
    }
}

impl runvil_journal::Journal for BlockingAdmitJournal {
    fn start(&self, input: &str) -> runvil_journal::Result<Box<dyn runvil_journal::RunWriter>> {
        self.inner.start(input)
    }

    fn snapshot(
        &self,
        run: RunId,
    ) -> runvil_journal::Result<Box<dyn runvil_journal::RunView + '_>> {
        self.inner.snapshot(run)
    }
}

impl StreamJournal for BlockingAdmitJournal {
    fn admit(
        &self,
        stream: &runvil_journal::Stream,
        key: &runvil_journal::Submission,
        input: &str,
    ) -> runvil_journal::Result<runvil_journal::Admission> {
        if key.as_ref() == self.target
            && let Some((entered, release)) = self.gate.lock().unwrap().take()
        {
            entered.send(()).unwrap();
            release.recv().unwrap();
        }
        self.inner.admit(stream, key, input)
    }

    fn status(
        &self,
        stream: &runvil_journal::Stream,
        key: &runvil_journal::Submission,
    ) -> runvil_journal::Result<Option<runvil_journal::Status>> {
        self.inner.status(stream, key)
    }

    fn receipt(
        &self,
        run: RunId,
        key: &runvil_journal::BatchId,
    ) -> runvil_journal::Result<Option<runvil_journal::Receipt>> {
        self.inner.receipt(run, key)
    }

    fn unfinished(&self, stream: &runvil_journal::Stream) -> runvil_journal::Result<Vec<RunId>> {
        self.inner.unfinished(stream)
    }

    fn resume(&self, run: RunId) -> runvil_journal::Result<Box<runvil_journal::StreamWriter>> {
        self.inner.resume(run)
    }

    fn reader(
        &self,
        stream: &runvil_journal::Stream,
    ) -> runvil_journal::Result<Box<dyn runvil_journal::StreamReader>> {
        self.inner.reader(stream)
    }
}

#[tokio::test]
async fn cancelled_admit_drops_recording_before_close_proceeds() {
    let (entered, notified) = tokio::sync::oneshot::channel();
    let (release, blocked) = std::sync::mpsc::channel();
    let journal = Journal::from_backend(BlockingAdmitJournal::new("cancelled", entered, blocked));
    let cancelled = input("cancelled");
    let mut admit = Box::pin(journal.admit(&cancelled));
    tokio::select! {
        result = &mut admit => panic!("completed before release: {:?}", result.err()),
        result = notified => result.unwrap(),
    }
    drop(admit);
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

#[tokio::test]
async fn submission_query_waits_for_cancelled_admission_without_settling_it() {
    let (entered, notified) = tokio::sync::oneshot::channel();
    let (release, blocked) = std::sync::mpsc::channel();
    let journal = Journal::from_backend(BlockingAdmitJournal::new("cancelled", entered, blocked));
    let cancelled = input("cancelled");
    let mut admit = Box::pin(journal.admit(&cancelled));
    tokio::select! {
        result = &mut admit => panic!("completed before release: {:?}", result.err()),
        result = notified => result.unwrap(),
    }
    drop(admit);
    let mut query = Box::pin(journal.contains_submission("cancelled"));
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(50), &mut query)
            .await
            .is_err()
    );
    release.send(()).unwrap();
    assert!(
        tokio::time::timeout(std::time::Duration::from_secs(5), query)
            .await
            .unwrap()
            .unwrap()
    );
    let turns = journal.turns().await.unwrap();
    assert_eq!(turns.len(), 1);
    assert_eq!(turns[0].count, 0);
    assert!(!turns[0].terminal, "a read cannot settle the admitted work");
    journal.close().await.unwrap();
}

#[tokio::test]
async fn cancelled_admit_allows_followup_admit_to_settle_turn_failed() {
    let (entered, notified) = tokio::sync::oneshot::channel();
    let (release, blocked) = std::sync::mpsc::channel();
    let journal = Arc::new(Journal::from_backend(BlockingAdmitJournal::new(
        "cancelled",
        entered,
        blocked,
    )));
    let cancelled = input("cancelled");
    let mut first = Box::pin(journal.admit(&cancelled));
    tokio::select! {
        result = &mut first => panic!("completed before release: {:?}", result.err()),
        result = notified => result.unwrap(),
    }
    drop(first);

    let mut followup = tokio::spawn({
        let journal = Arc::clone(&journal);
        async move { journal.admit(&input("followup")).await }
    });
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(50), &mut followup)
            .await
            .is_err()
    );
    release.send(()).unwrap();
    let mut recording = tokio::time::timeout(std::time::Duration::from_secs(5), followup)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    recording
        .event(&TurnEvent::Stopped {
            id: "followup".into(),
        })
        .await
        .unwrap();
    drop(recording);

    let turns = journal.turns().await.unwrap();
    assert_eq!(turns.len(), 2);
    assert_eq!(turns[0].input.id, "cancelled");
    assert!(turns[0].terminal);
    let cancelled = journal.events(&turns[0]).await.unwrap();
    assert_eq!(cancelled.events.len(), 1);
    assert!(matches!(&cancelled.events[0], TurnEvent::Failed { id, .. } if id == "cancelled"));
    Arc::try_unwrap(journal)
        .ok()
        .unwrap()
        .close()
        .await
        .unwrap();
}

#[tokio::test]
async fn read_stops_at_turn_boundary_when_next_turn_exceeds_page_size() {
    let journal = Journal::memory();

    let mut first = journal.admit(&input("turn-1")).await.unwrap();
    first
        .event(&TurnEvent::ToolStarted {
            id: "turn-1".into(),
            step: 1,
            name: "echo".into(),
        })
        .await
        .unwrap();
    first
        .event(&TurnEvent::Stopped {
            id: "turn-1".into(),
        })
        .await
        .unwrap();
    drop(first);

    let mut second = journal.admit(&input("turn-2")).await.unwrap();
    for step in 1..70 {
        second
            .event(&TurnEvent::ToolStarted {
                id: "turn-2".into(),
                step,
                name: "echo".into(),
            })
            .await
            .unwrap();
    }
    second
        .event(&TurnEvent::Stopped {
            id: "turn-2".into(),
        })
        .await
        .unwrap();
    drop(second);

    let turns = journal.turns().await.unwrap();
    assert_eq!(turns.len(), 2);
    assert_eq!(turns[0].count, 2);
    assert_eq!(turns[1].count, 70);

    let page = journal.read(&turns[0].replay).await.unwrap();
    assert_eq!(page.events.len(), 2);
    assert!(page.advanced);

    let followup = journal.read(&page.next).await.unwrap();
    assert!(followup.events.is_empty());
    assert!(!followup.advanced);
    assert_eq!(followup.next.after, page.next.after);

    assert_eq!(journal.events(&turns[0]).await.unwrap().events.len(), 2);
    assert_eq!(journal.events(&turns[1]).await.unwrap().events.len(), 70);
    journal.close().await.unwrap();
}

struct FailingReadJournal {
    inner: MemoryJournal,
    fail_reads: Arc<std::sync::atomic::AtomicBool>,
}

impl runvil_journal::Journal for FailingReadJournal {
    fn start(&self, input: &str) -> runvil_journal::Result<Box<dyn runvil_journal::RunWriter>> {
        self.inner.start(input)
    }

    fn snapshot(
        &self,
        run: RunId,
    ) -> runvil_journal::Result<Box<dyn runvil_journal::RunView + '_>> {
        self.inner.snapshot(run)
    }
}

impl StreamJournal for FailingReadJournal {
    fn admit(
        &self,
        stream: &runvil_journal::Stream,
        key: &runvil_journal::Submission,
        input: &str,
    ) -> runvil_journal::Result<runvil_journal::Admission> {
        self.inner.admit(stream, key, input)
    }

    fn status(
        &self,
        stream: &runvil_journal::Stream,
        key: &runvil_journal::Submission,
    ) -> runvil_journal::Result<Option<runvil_journal::Status>> {
        if self.fail_reads.load(std::sync::atomic::Ordering::Relaxed) {
            return Err(runvil_journal::Error::Storage {
                run: None,
                source: Box::new(io::Error::other("status unavailable")),
            });
        }
        self.inner.status(stream, key)
    }

    fn receipt(
        &self,
        run: RunId,
        key: &runvil_journal::BatchId,
    ) -> runvil_journal::Result<Option<runvil_journal::Receipt>> {
        self.inner.receipt(run, key)
    }

    fn unfinished(&self, stream: &runvil_journal::Stream) -> runvil_journal::Result<Vec<RunId>> {
        self.inner.unfinished(stream)
    }

    fn resume(&self, run: RunId) -> runvil_journal::Result<Box<runvil_journal::StreamWriter>> {
        self.inner.resume(run)
    }

    fn reader(
        &self,
        stream: &runvil_journal::Stream,
    ) -> runvil_journal::Result<Box<dyn runvil_journal::StreamReader>> {
        if self.fail_reads.load(std::sync::atomic::Ordering::Relaxed) {
            return Err(runvil_journal::Error::Storage {
                run: None,
                source: Box::new(io::Error::other("read unavailable")),
            });
        }
        self.inner.reader(stream)
    }
}

#[tokio::test]
async fn read_failures_report_read_storage() {
    let fail_reads = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let journal = Journal::from_backend(FailingReadJournal {
        inner: MemoryJournal::new(),
        fail_reads: Arc::clone(&fail_reads),
    });
    let mut recording = journal.admit(&input("one")).await.unwrap();
    recording
        .event(&TurnEvent::Stopped { id: "one".into() })
        .await
        .unwrap();
    drop(recording);

    let mut saved = journal.turns().await.unwrap();
    assert_eq!(saved.len(), 1);

    // Count mismatch in events() reports READ_STORAGE.
    saved[0].count = 2;
    assert_eq!(journal.events(&saved[0]).await.err(), Some(READ_STORAGE));
    saved[0].count = 1;

    // Backend read errors report READ_STORAGE across turns(), read(), and events().
    fail_reads.store(true, std::sync::atomic::Ordering::Relaxed);
    assert_eq!(
        journal.contains_submission("one").await.err(),
        Some(READ_STORAGE)
    );
    assert_eq!(
        journal.contains_submission("absent").await.err(),
        Some(READ_STORAGE)
    );
    assert_eq!(journal.turns().await.err(), Some(READ_STORAGE));
    assert_eq!(
        journal.read(&saved[0].replay).await.err(),
        Some(READ_STORAGE)
    );
    assert_eq!(journal.events(&saved[0]).await.err(), Some(READ_STORAGE));

    fail_reads.store(false, std::sync::atomic::Ordering::Relaxed);
    assert!(journal.contains_submission("one").await.unwrap());
    assert!(!journal.contains_submission("absent").await.unwrap());
    journal.close().await.unwrap();
}
