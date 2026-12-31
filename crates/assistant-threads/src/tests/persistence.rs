use std::sync::atomic::{AtomicUsize, Ordering};

use runvil_journal::{SqliteJournal, StreamJournal};

use super::*;

#[tokio::test]
async fn reopening_preserves_the_exact_uuid_identity_used_by_saved_drafts() {
    let directory = tempfile::tempdir().unwrap();
    let thread = "A3D9E227-37A1-4BED-84CF-16F982BCE231";
    let mut threads = Threads::open(directory.path()).await.unwrap();
    assert!(!threads.contains(thread));
    let mut first = start(&mut threads, key(thread, "first")).await.unwrap();
    assert!(first.next().await.unwrap().is_terminal());
    threads.shutdown().await;
    let mut threads = Threads::open(directory.path()).await.unwrap();
    assert!(
        threads.contains(thread),
        "cold history exists before selection"
    );
    assert!(
        !threads.contains(&thread.to_lowercase()),
        "identity spelling stays exact"
    );
    let replay = threads
        .resume(&key(thread, "first"), 0)
        .expect("same saved chat identity");
    assert_eq!(replay.restore_with_status().1.input.thread, thread);
    assert_eq!(threads.entries.len(), 1);
    let mut next = start(&mut threads, key(thread, "next")).await.unwrap();
    assert!(next.next().await.unwrap().is_terminal());
    assert_eq!(threads.entries.len(), 1);
    assert!(threads.forget(thread).await);
    assert!(!threads.contains(thread));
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
    recording
        .event(&TurnEvent::Stopped {
            id: "fixture".into(),
        })
        .await
        .unwrap();
}

#[tokio::test]
async fn a_lost_steering_ack_retains_the_consumption_record_without_reexecution() {
    let (mut threads, tx, _) = running().await;
    let turn = key("chat", "turn");
    let (committed, stored) = oneshot::channel();
    drop(stored);
    tx.send(Activity::Steered {
        request: "queued".into(),
        text: "Be brief".into(),
        committed,
    })
    .await
    .unwrap();
    let mut current = threads.resume(&turn, 0).unwrap();
    assert!(matches!(
        &*current.next().await.unwrap(),
        TurnEvent::Steered { request, text, .. }
            if request == "queued" && text == "Be brief"
    ));
    current.stop(&turn).await;
    assert!(matches!(
        &*current.next().await.unwrap(),
        TurnEvent::Stopped { .. }
    ));
    let historical = threads.history(vec![]).next().await.unwrap().unwrap();
    assert!(matches!(historical.events.as_slice(), [
        TurnEvent::Steered { request, text, .. }, TurnEvent::Stopped { .. }
    ] if request == "queued" && text == "Be brief"));
    threads.shutdown().await;
}

#[tokio::test]
async fn failed_durable_barrier_never_releases_the_next_step() {
    for barrier in ["intent", "output", "steering", "checkpoint"] {
        let journal = Arc::new(Journal::memory());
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
                    outcome: assistant_chat::ToolOutcome::Completed { duration_ms: 1 },
                    text: "completed effect".into(),
                    committed,
                },
                "steering" => Activity::Steered {
                    request: "queued".into(),
                    text: "Be brief".into(),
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
                terminal: crate::terminal::Heads::default().publisher("fixture"),
                publish,
                approvals_disabled: watch::Sender::new(false),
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
    let journal = Arc::new(Journal::memory());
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
    journal.admit(request).await.unwrap()
}

async fn disk_journal(root: &std::path::Path, thread: &str) -> Arc<Journal> {
    let directory = root.join(thread);
    std::fs::create_dir_all(&directory).unwrap();
    Arc::new(
        Journal::open_or_create(directory.join("journal.sqlite"))
            .await
            .unwrap(),
    )
}

async fn completed(journal: &Arc<Journal>, request: &TurnInput, saved: &str) {
    let mut recording = recording(journal, request).await;
    recording.checkpoint(saved.into()).await.unwrap();
    recording
        .event(&TurnEvent::Stopped {
            id: request.id.clone(),
        })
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
        // Simulate process loss between Core admission and the first public record.
        let path = directory.path().join(&thread).join("journal.sqlite");
        let request = input(&thread, "interrupted");
        tokio::task::spawn_blocking(move || {
            let raw = SqliteJournal::open_existing(&path).unwrap();
            drop(
                raw.admit(
                    &"chat".parse().unwrap(),
                    &request.id.parse().unwrap(),
                    &serde_json::to_string(&request).unwrap(),
                )
                .unwrap(),
            );
        })
        .await
        .unwrap();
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
    tokio::task::spawn_blocking(move || {
        drop(SqliteJournal::open_or_create(&path.join("journal.sqlite")).unwrap());
    })
    .await
    .unwrap();
    let interrupted_initialization = uuid::Uuid::new_v4().to_string();
    let path = directory.path().join(&interrupted_initialization);
    std::fs::create_dir(&path).unwrap();
    tokio::task::spawn_blocking(move || {
        let raw = SqliteJournal::open_or_create(&path.join("journal.sqlite")).unwrap();
        drop(
            raw.admit(
                &"chat".parse().unwrap(),
                &"assistant.initialize".parse().unwrap(),
                "",
            )
            .unwrap(),
        );
    })
    .await
    .unwrap();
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

async fn start_persistent_busy(
    threads: &mut Threads,
    request: TurnInput,
) -> mpsc::Sender<Activity> {
    let directory = threads.persistent_dir(&request.thread).unwrap();
    let recording = threads.record_input(&request, directory).await.unwrap();
    let replay = recording.replay();
    let journal = Arc::clone(&threads.entries[&request.thread].journal);
    let (tx, rx) = mpsc::channel(2);
    let (control, commands) = mpsc::channel(8);
    let (steering, _input) = mpsc::channel(Steering::LIMIT);
    let (publish, feed) = watch::channel(Timeline::default());
    let started = Instant::now();
    let task = tokio::spawn(run_turn(
        request.id.clone(),
        started,
        pending(),
        rx,
        commands,
        steering,
        TurnState {
            terminal: threads.heads.publisher(&request.thread),
            publish,
            approvals_disabled: threads.approvals_disabled.clone(),
            recording,
        },
    ));
    let thread = threads.entries.get_mut(&request.thread).unwrap();
    thread.latest = Some(Turn {
        input: Arc::new(request),
        follow_up: Arc::new(watch::Sender::new(FollowUp::default())),
        started,
        feed,
        control,
        task: Some(task),
        replay,
        reader: Arc::downgrade(&journal),
    });
    tx
}

#[tokio::test]
async fn forget_rejects_differently_spelled_uuid_while_busy_and_idle() {
    let directory = tempfile::tempdir().unwrap();
    let thread = "A3D9E227-37A1-4BED-84CF-16F982BCE231";
    let lowercase = thread.to_lowercase();
    let dir = directory.path().join(&lowercase);
    let mut threads = Threads::open(directory.path()).await.unwrap();
    let live = key(thread, "live");
    let _tx = start_persistent_busy(&mut threads, input(thread, "live")).await;

    // While busy: differently-spelled alias must be rejected without touching disk or entries.
    assert!(!threads.forget(&lowercase).await);
    assert!(dir.exists());
    assert!(dir.join("journal.sqlite").exists());
    assert!(threads.resume(&live, 0).is_some());

    // Stop the turn so the conversation becomes idle.
    let mut sub = threads.resume(&live, 0).unwrap();
    sub.stop(&live).await;
    assert!(sub.next().await.unwrap().is_terminal());
    assert!(sub.next().await.is_none());
    drop(sub);

    // While idle: differently-spelled alias must still be rejected.
    assert!(!threads.forget(&lowercase).await);
    assert!(dir.exists());
    assert!(dir.join("journal.sqlite").exists());
    assert!(threads.resume(&live, 0).is_some());

    // Original spelling removes the chat and is idempotent on retry.
    assert!(threads.forget(thread).await);
    assert!(threads.forget(thread).await);
    assert!(!dir.exists());
    assert!(threads.resume(&live, 0).is_none());
    threads.shutdown().await;
}

#[tokio::test]
async fn failed_admit_on_uppercase_uuid_does_not_block_reopen_retry() {
    let directory = tempfile::tempdir().unwrap();
    let thread = "A3D9E227-37A1-4BED-84CF-16F982BCE231";
    let mut threads = Threads::open(directory.path()).await.unwrap();
    assert_eq!(
        start(&mut threads, key(thread, "assistant.initialize"))
            .await
            .err(),
        Some("Invalid request identifier.")
    );
    threads.shutdown().await;
    let mut threads = Threads::open(directory.path()).await.unwrap();
    assert!(threads.entries.is_empty());
    let mut first = start(&mut threads, key(thread, "first")).await.unwrap();
    assert!(first.next().await.unwrap().is_terminal());
    threads.shutdown().await;
}

#[tokio::test]
async fn invalid_checkpoint_publishes_durable_failure_across_restart() {
    let directory = tempfile::tempdir().unwrap();
    let thread = uuid::Uuid::new_v4().to_string();
    let journal = disk_journal(directory.path(), &thread).await;
    completed(&journal, &input(&thread, "first"), "{invalid json").await;
    drop(journal);

    let mut threads = Threads::open(directory.path()).await.unwrap();
    let mut second = start(&mut threads, key(&thread, "second")).await.unwrap();
    assert!(matches!(
        &*second.next().await.unwrap(),
        TurnEvent::Failed { id, message }
            if id == "second" && message == "Saved conversation is invalid."
    ));
    assert!(second.next().await.is_none());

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
        ["first", "second"]
    );
    assert!(matches!(
        turns[1].events.as_slice(),
        [TurnEvent::Failed { id, message }]
            if id == "second" && message == "Saved conversation is invalid."
    ));

    threads.shutdown().await;
    let mut threads = Threads::open(directory.path()).await.unwrap();
    let mut history = threads.history(vec![]);
    let mut reopened_turns = Vec::new();
    while let Some(turn) = history.next().await.unwrap() {
        reopened_turns.push(turn);
    }
    assert_eq!(
        reopened_turns
            .iter()
            .map(|turn| turn.input.id.as_str())
            .collect::<Vec<_>>(),
        ["first", "second"]
    );
    assert!(matches!(
        reopened_turns[1].events.as_slice(),
        [TurnEvent::Failed { id, message }]
            if id == "second" && message == "Saved conversation is invalid."
    ));
    threads.shutdown().await;
}

#[tokio::test]
async fn approvals_disabled_starts_false_on_open_and_resets_after_restart() {
    timeout(Duration::from_secs(2), async {
        let dir = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let mut threads = Threads::open(dir.path()).await.unwrap();
        assert!(!*threads.approvals_disabled().borrow());

        let turn = key(&thread, "turn");
        let tx = start_persistent_busy(&mut threads, input(&thread, "turn")).await;
        let mut window = threads.resume(&turn, 0).unwrap();
        let decision = review(&tx, 1);
        window.next().await.unwrap();
        window
            .decide(&turn, approval(1), Decision::DisableApprovals)
            .await;
        assert!(decision.await.unwrap());
        resolved(&mut window, approval(1), true).await;
        assert!(*threads.approvals_disabled().borrow());
        threads.shutdown().await;

        assert!(
            !*Threads::open(dir.path())
                .await
                .unwrap()
                .approvals_disabled()
                .borrow()
        );
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn turn_scope_history_survives_restart_without_restoring_permission() {
    timeout(Duration::from_secs(3), async {
        let dir = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let mut threads = Threads::open(dir.path()).await.unwrap();
        let turn = key(&thread, "turn");
        let tx = start_persistent_busy(&mut threads, input(&thread, "turn")).await;
        let mut window = threads.resume(&turn, 0).unwrap();
        let decision = review(&tx, 1);
        window.next().await.unwrap();
        window.decide(&turn, approval(1), Decision::Turn).await;
        assert!(decision.await.unwrap());
        resolved(&mut window, approval(1), true).await;
        assert!(matches!(
            &*window.next().await.unwrap(),
            TurnEvent::ApprovalsForTurn { .. }
        ));
        threads.shutdown().await;
        drop(window);
        let mut threads = Threads::open(dir.path()).await.unwrap();
        let mut restored = threads.resume(&turn, 0).unwrap();
        assert!(!restored.status().approvals_for_turn);
        let mut marker = false;
        while let Some(event) = restored.next().await {
            marker |= matches!(&*event, TurnEvent::ApprovalsForTurn { .. });
            assert!(!restored.status().approvals_for_turn);
        }
        assert!(marker);
        let next_key = key(&thread, "next");
        let next_tx = start_persistent_busy(&mut threads, input(&thread, "next")).await;
        let mut next = threads.resume(&next_key, 0).unwrap();
        let decision = review(&next_tx, 1);
        assert!(matches!(
            &*next.next().await.unwrap(),
            TurnEvent::Permission {
                automatic: false,
                ..
            }
        ));
        next.stop(&next_key).await;
        assert!(!decision.await.unwrap());
        threads.shutdown().await;
    })
    .await
    .unwrap();
}
