use std::sync::atomic::{AtomicUsize, Ordering};

use runvil_journal::Batch;

use super::*;

#[tokio::test]
async fn reopening_preserves_the_exact_uuid_identity_used_by_saved_drafts() {
    let directory = tempfile::tempdir().unwrap();
    let thread = "A3D9E227-37A1-4BED-84CF-16F982BCE231";
    let mut threads = Threads::open(directory.path()).await.unwrap();
    let mut first = start(&mut threads, key(thread, "first")).await.unwrap();
    assert!(first.next().await.unwrap().is_terminal());
    threads.shutdown().await;
    let mut threads = Threads::open(directory.path()).await.unwrap();
    let replay = threads
        .resume(&key(thread, "first"), 0)
        .expect("same saved chat identity");
    assert_eq!(replay.restore_with_status().1.input.thread, thread);
    assert_eq!(threads.entries.len(), 1);
    let mut next = start(&mut threads, key(thread, "next")).await.unwrap();
    assert!(next.next().await.unwrap().is_terminal());
    assert_eq!(threads.entries.len(), 1);
    assert!(threads.forget(thread).await);
    assert!(
        std::fs::read_dir(directory.path())
            .unwrap()
            .next()
            .is_none()
    );
}

#[tokio::test]
async fn replay_crosses_multiple_pages_from_a_nonzero_cursor_without_reexecution() {
    let (mut threads, tx, _) = running().await;
    for index in 0..150 {
        tx.send(Activity::Update {
            text: format!("response {index}"),
            tokens: None,
            window: None,
        })
        .await
        .unwrap();
    }
    let (committed, stored) = oneshot::channel();
    tx.send(Activity::ToolStarted {
        step: 1,
        name: "Fixture".into(),
        committed,
    })
    .await
    .unwrap();
    stored.await.unwrap();
    let turn = key("chat", "turn");
    let mut replay = threads.resume(&turn, 70).unwrap();
    for index in 70..150 {
        assert!(
            matches!(&*replay.next().await.unwrap(), TurnEvent::Update { text, .. } if text == &format!("response {index}"))
        );
    }
    assert!(matches!(
        &*replay.next().await.unwrap(),
        TurnEvent::ToolStarted { step: 1, .. }
    ));
    replay.stop(&turn).await;
    assert!(matches!(
        &*replay.next().await.unwrap(),
        TurnEvent::Stopped { .. }
    ));
    assert!(replay.next().await.is_none());
    let historical = threads.history(vec![]).next().await.unwrap().unwrap();
    assert_eq!(historical.events.len(), 152);
    threads.shutdown().await;
}

#[tokio::test]
async fn committed_checkpoint_survives_a_lost_acknowledgment_and_preserves_hot_conversation() {
    let (mut threads, tx, _) = running().await;
    let original = Arc::clone(&threads.entries["chat"].conversation);
    let saved = checkpoint();
    let (committed, stored) = oneshot::channel();
    drop(stored);
    tx.send(Activity::Checkpoint {
        state: saved.clone(),
        committed,
    })
    .await
    .unwrap();
    let (committed, stored) = oneshot::channel();
    tx.send(Activity::ToolStarted {
        step: 1,
        name: "Fixture".into(),
        committed,
    })
    .await
    .unwrap();
    stored.await.unwrap();
    let turn = key("chat", "turn");
    let mut current = threads.resume(&turn, 0).unwrap();
    current.stop(&turn).await;
    while current.next().await.is_some() {}
    let mut next = start(&mut threads, key("chat", "fresh")).await.unwrap();
    assert!(next.next().await.unwrap().is_terminal());
    assert!(Arc::ptr_eq(
        &original,
        &threads.entries["chat"].conversation
    ));
    assert_eq!(original.lock().await.checkpoint().unwrap(), saved);
    threads.shutdown().await;
}

async fn end_writer(recording: &mut Recording) {
    let mut batch = Batch::new(
        uuid::Uuid::new_v4().to_string().parse().unwrap(),
        "closed fixture",
    );
    batch.terminal = Some("closed".into());
    recording.writer.commit(batch).await.unwrap();
}

#[tokio::test]
async fn failed_intent_output_or_checkpoint_barrier_never_releases_the_next_step() {
    for barrier in ["intent", "output", "checkpoint"] {
        let journal = Arc::new(Journal::memory().await.unwrap());
        journal::initialize(&journal).await.unwrap();
        let mut recording = recording(&journal, &input("chat", "turn")).await;
        end_writer(&mut recording).await;
        let (publish, feed) = watch::channel(Timeline::default());
        let (_control, commands) = mpsc::channel(1);
        let (tx, rx) = mpsc::channel(1);
        let (steering, _) = mpsc::channel(1);
        let effects = Arc::new(AtomicUsize::new(0));
        let observed = Arc::clone(&effects);
        let answer = async move {
            let (committed, stored) = oneshot::channel();
            let activity = match barrier {
                "intent" => Activity::ToolStarted {
                    step: 1,
                    name: "Fixture".into(),
                    committed,
                },
                "output" => Activity::Output {
                    step: 1,
                    approved: true,
                    duration_ms: Some(1),
                    failed: false,
                    text: "completed effect".into(),
                    committed,
                },
                _ => Activity::Checkpoint {
                    state: checkpoint(),
                    committed,
                },
            };
            tx.send(activity).await.unwrap();
            if stored.await.is_ok() {
                observed.fetch_add(1, Ordering::SeqCst);
            }
            pending().await
        };
        run_turn(
            "turn".into(),
            Instant::now(),
            answer,
            rx,
            commands,
            steering,
            TurnState {
                publish,
                approval_mode: watch::Sender::new(false),
                recording,
            },
        )
        .await;
        assert_eq!(effects.load(Ordering::SeqCst), 0);
        assert_eq!(feed.borrow().failure, Some(STORAGE));
        assert_eq!(feed.borrow().status("turn").through, 0);
    }
}

#[tokio::test]
async fn failed_approval_commit_never_grants_or_disables_reviews() {
    let journal = Arc::new(Journal::memory().await.unwrap());
    journal::initialize(&journal).await.unwrap();
    let mut recording = recording(&journal, &input("chat", "turn")).await;
    let (publish, _feed) = watch::channel(Timeline::default());
    let mode = watch::Sender::new(false);
    let (decision, receive) = oneshot::channel();
    let mut reviews = approvals::Reviews::default();
    reviews
        .request(
            "turn",
            approval(1),
            (PermissionRequest::new("fixture.write", "sample"), decision),
            &publish,
            false,
            &mut recording,
        )
        .await
        .unwrap();
    end_writer(&mut recording).await;
    assert_eq!(
        reviews
            .decide(
                "turn",
                approval(1),
                Decision::DisableApprovals,
                &publish,
                &mode,
                &mut recording
            )
            .await,
        Err(STORAGE)
    );
    assert!(receive.await.is_err());
    assert!(!*mode.borrow());
}

#[tokio::test]
async fn deletion_releases_storage_despite_stale_history_and_subscription_handles() {
    let directory = tempfile::tempdir().unwrap();
    let thread = uuid::Uuid::new_v4().to_string();
    let journal = disk_journal(directory.path(), &thread).await;
    completed(&journal, &input(&thread, "saved"), &checkpoint()).await;
    drop(journal);
    let mut threads = Threads::open(directory.path()).await.unwrap();
    let mut replay = threads.resume(&key(&thread, "saved"), 0).unwrap();
    let mut history = threads.history(vec![]);
    let held_reader = Arc::clone(&threads.entries[&thread].journal);
    assert!(!threads.forget(&thread).await);
    assert!(threads.resume(&key(&thread, "saved"), 0).is_some());
    drop(held_reader);
    assert!(threads.forget(&thread).await);
    assert!(threads.forget(&thread).await);
    assert!(!directory.path().join(&thread).exists());
    assert!(history.next().await.unwrap().is_none());
    assert!(
        replay
            .next()
            .await
            .is_none_or(|event| matches!(&*event, TurnEvent::Failed { .. }))
    );
    threads.shutdown().await;
    let reopened = Threads::open(directory.path()).await.unwrap();
    assert!(reopened.entries.is_empty());
}

fn input(thread: &str, id: &str) -> TurnInput {
    TurnInput {
        thread: thread.into(),
        id: id.into(),
        prompt: "Remember the greeting".into(),
        ..TurnInput::default()
    }
}

fn checkpoint() -> String {
    let saved = serde_json::json!({
        "history": [
            {"role":"user", "blocks":[{"type":"text", "text":"Remember Ada"}]},
            {"role":"assistant", "blocks":[{"type":"text", "text":"Hello Ada"}]}
        ],
        "replay_model": null
    })
    .to_string();
    let mut conversation = Conversation::default();
    conversation.restore_checkpoint(&saved).unwrap();
    conversation.checkpoint().unwrap()
}

async fn recording(journal: &Arc<Journal>, request: &TurnInput) -> Recording {
    let Begin::New(writer) = journal
        .begin(
            STREAM.parse().unwrap(),
            request.id.clone().try_into().unwrap(),
            serde_json::to_string(request).unwrap(),
        )
        .await
        .unwrap()
    else {
        panic!("new submission")
    };
    Recording {
        writer,
        journal: Arc::clone(journal),
    }
}

async fn disk_journal(root: &std::path::Path, thread: &str) -> Arc<Journal> {
    let directory = root.join(thread);
    std::fs::create_dir_all(&directory).unwrap();
    let journal = Arc::new(
        Journal::open_or_create(directory.join("journal.sqlite"))
            .await
            .unwrap(),
    );
    journal::initialize(&journal).await.unwrap();
    journal
}

async fn completed(journal: &Arc<Journal>, request: &TurnInput, saved: &str) {
    let mut recording = recording(journal, request).await;
    recording
        .append(&Record::Input(request.clone()), Some(saved.into()), false)
        .await
        .unwrap();
    recording
        .append(
            &Record::Event(TurnEvent::Stopped {
                id: request.id.clone(),
            }),
            None,
            true,
        )
        .await
        .unwrap();
}

#[tokio::test]
async fn begin_only_recovery_preserves_prior_history_in_process_and_after_restart() {
    for restart in [false, true] {
        let directory = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let saved = checkpoint();
        let journal = disk_journal(directory.path(), &thread).await;
        completed(&journal, &input(&thread, "first"), &saved).await;
        drop(journal);
        let mut threads = Threads::open(directory.path()).await.unwrap();
        let journal = Arc::clone(&threads.entries[&thread].journal);
        // Admission committed, but the first public record never reached storage.
        drop(recording(&journal, &input(&thread, "interrupted")).await);
        drop(journal);
        if restart {
            threads.shutdown().await;
            threads = Threads::open(directory.path()).await.unwrap();
        }
        let mut next = start(&mut threads, key(&thread, "fresh")).await.unwrap();
        assert!(next.next().await.unwrap().is_terminal());
        assert_eq!(
            threads.entries[&thread]
                .conversation
                .lock()
                .await
                .checkpoint()
                .unwrap(),
            saved
        );
        let mut history = threads.history(vec![]);
        let mut turns = Vec::new();
        while let Some(turn) = history.next().await.unwrap() {
            turns.push(turn);
        }
        assert_eq!(
            turns
                .iter()
                .map(|turn| turn.input.id.as_str())
                .collect::<Vec<_>>(),
            ["first", "interrupted", "fresh"]
        );
        assert!(
            matches!(turns[1].events.as_slice(), [TurnEvent::Failed { message, .. }] if message.contains("No work was retried"))
        );
        assert!(
            start(&mut threads, key(&thread, "interrupted"))
                .await
                .is_err()
        );
        threads.shutdown().await;
    }
}

#[tokio::test]
async fn empty_creation_boundaries_do_not_hide_other_conversations() {
    let directory = tempfile::tempdir().unwrap();
    let empty_directory = uuid::Uuid::new_v4().to_string();
    std::fs::create_dir(directory.path().join(&empty_directory)).unwrap();
    let empty_journal = uuid::Uuid::new_v4().to_string();
    let path = directory.path().join(&empty_journal);
    std::fs::create_dir(&path).unwrap();
    drop(
        Journal::open_or_create(path.join("journal.sqlite"))
            .await
            .unwrap(),
    );
    let interrupted_initialization = uuid::Uuid::new_v4().to_string();
    let path = directory.path().join(&interrupted_initialization);
    std::fs::create_dir(&path).unwrap();
    let journal = Journal::open_or_create(path.join("journal.sqlite"))
        .await
        .unwrap();
    drop(
        journal
            .begin(
                STREAM.parse().unwrap(),
                journal::INITIALIZATION.parse().unwrap(),
                "",
            )
            .await
            .unwrap(),
    );
    drop(journal);
    let existing = uuid::Uuid::new_v4().to_string();
    let journal = disk_journal(directory.path(), &existing).await;
    completed(&journal, &input(&existing, "saved"), &checkpoint()).await;
    drop(journal);
    let mut threads = Threads::open(directory.path()).await.unwrap();
    assert!(threads.resume(&key(&existing, "saved"), 0).is_some());
    for thread in [
        &empty_directory,
        &empty_journal,
        &interrupted_initialization,
    ] {
        let mut turn = start(&mut threads, key(thread, "first")).await.unwrap();
        assert!(turn.next().await.unwrap().is_terminal());
    }
    threads.shutdown().await;
}
