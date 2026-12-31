mod persistence;

use std::future::pending;
use std::time::Duration;

use assistant_inference::Catalog;
use assistant_protocol::Attachment;
use runvil_host::plugin::PermissionRequest;
use tokio::sync::oneshot;
use tokio::time::timeout;

use super::*;

fn key(thread: &str, id: &str) -> TurnKey {
    TurnKey {
        thread: thread.into(),
        id: id.into(),
    }
}

fn queued(id: &str, text: &str) -> QueuedText {
    QueuedText {
        plugins: None,
        id: id.into(),
        text: text.into(),
    }
}

// Invalid input completes locally without opening a provider.
async fn start(threads: &mut Threads, key: TurnKey) -> Result<Subscription, &'static str> {
    threads
        .start(
            TurnInput {
                thread: key.thread,
                id: key.id,
                ..TurnInput::default()
            },
            Catalog::default().settings(String::new(), None),
            Question::new(String::new()),
            PendingMessages::default(),
        )
        .await
}

#[tokio::test]
async fn each_chat_retains_its_latest_replay_and_all_submitted_ids() {
    let mut threads = Threads::memory();
    let first = key("chat", "1");
    let second = key("chat", "2");
    let other = key("other", "1");
    assert!(!threads.contains_submission(&first).await.unwrap());
    assert!(
        !threads.contains("chat"),
        "receipt reads must not create a conversation"
    );
    assert!(threads.resume(&first, 0).is_none());
    for turn in [&first, &second, &other] {
        let mut subscription = start(&mut threads, turn.clone()).await.unwrap();
        assert!(matches!(
            &*subscription.next().await.unwrap(),
            TurnEvent::Failed { id, .. } if *id == turn.id
        ));
        assert!(subscription.next().await.is_none());
        let replay = threads.resume(turn, 0).unwrap();
        assert_eq!(replay.status().through, 1);
        let input = replay.restore_with_status().1.input;
        assert_eq!(input.thread, turn.thread);
        assert_eq!(input.id, turn.id);
        assert!(threads.resume(turn, 1).is_none());
        assert!(start(&mut threads, first.clone()).await.is_err());
    }
    assert!(threads.resume(&first, 0).is_none());
    assert!(threads.resume(&second, 0).is_some());
    assert!(
        threads.contains_submission(&first).await.unwrap(),
        "older consumed identities outlive the latest replay"
    );
    assert!(threads.contains_submission(&second).await.unwrap());
    assert!(
        !threads
            .contains_submission(&key("chat", "missing"))
            .await
            .unwrap()
    );
    assert!(
        !threads
            .contains_submission(&key("CHAT", "1"))
            .await
            .unwrap()
    );
    assert!(threads.forget("chat").await);
    assert!(threads.forget("chat").await);
    assert!(!threads.contains_submission(&first).await.unwrap());
    assert!(threads.resume(&other, 0).is_some());
    assert!(start(&mut threads, first).await.is_ok());
    let chat = Arc::downgrade(&threads.entries["chat"].conversation);
    let idle = Arc::downgrade(&threads.entries["other"].conversation);
    threads.shutdown().await;
    assert!(chat.upgrade().is_none());
    assert!(idle.upgrade().is_none());
}

#[tokio::test]
async fn follow_up_is_bounded_and_stays_with_the_turn_after_a_missed_terminal() {
    let mut threads = Threads::memory();
    let turn = key("chat", "1");
    let mut window = start(&mut threads, turn.clone()).await.unwrap();
    let limit = "β".repeat(32 * 1024);
    let mut queue: Vec<_> = (0..7).map(|i| queued(&i.to_string(), "  same\n")).collect();
    queue.push(queued(&"β".repeat(32), &limit));
    let window_writer = window.follow_up_writer();
    window_writer.remember(&turn, String::new(), Some(queue.clone()));
    window_writer.remember(&turn, limit.clone(), None);
    window_writer.remember(&turn, format!("{limit}x"), Some(vec![]));
    window_writer.remember(&key("other", "1"), "wrong thread".into(), Some(vec![]));
    window_writer.remember(&key("chat", "2"), "wrong turn".into(), Some(vec![]));
    assert!(matches!(
        &*window.next().await.unwrap(),
        TurnEvent::Failed { .. }
    ));
    drop(window);

    let replay = threads.resume(&turn, 0).unwrap();
    let saved = replay.restore_with_status().1;
    assert_eq!(saved.follow_up, limit);
    assert_eq!(saved.queue, queue);
    assert_eq!(saved.steering, None);
    assert_eq!(replay.status().through, 1);
    let other = threads.resume(&turn, 0).unwrap();
    let replay_writer = replay.follow_up_writer();
    replay_writer.remember(&turn, String::new(), Some(vec![]));
    assert_eq!(other.restore_with_status().1.follow_up, "");
    assert_eq!(other.restore_with_status().1.queue, []);

    let next = start(&mut threads, key("chat", "2")).await.unwrap();
    replay_writer.remember(&turn, "late edit".into(), Some(queue));
    assert_eq!(next.restore_with_status().1.follow_up, "");
    assert_eq!(next.restore_with_status().1.queue, []);
    threads.shutdown().await;
}

#[tokio::test]
async fn invalid_queue_rejects_the_entire_update() {
    let (mut threads, _tx, mut input) = running().await;
    let turn = key("chat", "turn");
    let window = threads.resume(&turn, 0).unwrap();
    let original = vec![queued("a", "one"), queued("b", "two")];
    let window_writer = window.follow_up_writer();
    window_writer.remember(&turn, "draft".into(), Some(original.clone()));
    for invalid in [
        (0..9).map(|i| queued(&i.to_string(), "ok")).collect(),
        vec![queued("a", "one"), queued("a", "two")],
        vec![queued("  ", "text")],
        vec![queued(&"β".repeat(33), "text")],
        vec![queued("a", " \n ")],
        vec![queued("a", &"β".repeat(32 * 1024 + 1))],
    ] {
        window_writer.remember(&turn, "bad".into(), Some(invalid));
        let restored = window.restore_with_status().1;
        assert_eq!(restored.follow_up, "draft");
        assert_eq!(restored.queue, original);
    }
    assert_eq!(window.status().through, 0);
    assert!(input.try_recv().is_err());
    threads.shutdown().await;
}

// Drive the same turn task with a suspended model and explicit activity.
async fn running() -> (Threads, mpsc::Sender<Activity>, mpsc::Receiver<Steering>) {
    running_with(|_| pending()).await
}

async fn running_with<F>(
    answer: impl FnOnce(mpsc::Sender<Activity>) -> F,
) -> (Threads, mpsc::Sender<Activity>, mpsc::Receiver<Steering>)
where
    F: Future<Output = Result<Answer, &'static str>> + Send + 'static,
{
    let request = TurnInput {
        thread: "chat".into(),
        id: "turn".into(),
        prompt: "Inspect my copy".into(),
        files: vec![Attachment::ToolFile {
            name: "notes.txt".into(),
            text: "original copy".into(),
        }],
        ..TurnInput::default()
    };
    let mut threads = Threads::memory();
    let (tx, input) = scripted_turn(&mut threads, request, answer).await;
    (threads, tx, input)
}

async fn scripted_turn<F>(
    threads: &mut Threads,
    request: TurnInput,
    answer: impl FnOnce(mpsc::Sender<Activity>) -> F,
) -> (mpsc::Sender<Activity>, mpsc::Receiver<Steering>)
where
    F: Future<Output = Result<Answer, &'static str>> + Send + 'static,
{
    assert!(
        !threads
            .entries
            .get(&request.thread)
            .is_some_and(Thread::busy)
    );
    if !threads.entries.contains_key(&request.thread) {
        let journal = Arc::new(Journal::memory());
        threads.entries.insert(
            request.thread.clone(),
            Thread {
                conversation: Arc::default(),
                journal,
                latest: None,
            },
        );
    }
    if !threads.heads.0.borrow().contains_key(&request.thread) {
        threads
            .heads
            .set(&request.thread, TerminalHead::Known(None));
    }
    let journal = Arc::clone(&threads.entries[&request.thread].journal);
    let recording = journal.admit(&request).await.unwrap();
    let replay = recording.replay();
    let (tx, rx) = mpsc::channel(2);
    let (control, commands) = mpsc::channel(8);
    let (steering, input) = mpsc::channel(Steering::LIMIT);
    let (publish, feed) = watch::channel(Timeline::default());
    let started = Instant::now();
    let task = tokio::spawn(run_turn(
        request.id.clone(),
        started,
        answer(tx.clone()),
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
    (tx, input)
}

fn approval(step: u32) -> ApprovalKey {
    ApprovalKey { step, request: 1 }
}

#[tokio::test]
async fn turn_scope_is_confirmed_rejoined_and_expires_without_affecting_other_chats() {
    timeout(Duration::from_secs(3), async {
        let (mut threads, tx, _) = running().await;
        let (other, _) = scripted_turn(
            &mut threads,
            TurnInput {
                thread: "other".into(),
                id: "turn".into(),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        let first = review(&tx, 1);
        window.next().await.unwrap();
        window.decide(&turn, approval(99), Decision::Turn).await;
        window.decide(&turn, approval(1), Decision::Deny).await;
        assert!(!first.await.unwrap());
        resolved(&mut window, approval(1), false).await;
        window.decide(&turn, approval(1), Decision::Turn).await;
        assert!(!window.status().approvals_for_turn);
        let second = review(&tx, 2);
        window.next().await.unwrap();
        window.decide(&turn, approval(2), Decision::Turn).await;
        assert!(second.await.unwrap());
        resolved(&mut window, approval(2), true).await;
        // A lost marker reply is recovered from the live authoritative snapshot.
        let mut rejoined = threads.resume(&turn, 0).unwrap();
        let marker = window.next().await.unwrap();
        assert!(matches!(
            &*marker,
            TurnEvent::ApprovalsForTurn {
                step: 2,
                request: 1,
                ..
            }
        ));
        assert!(rejoined.status().approvals_for_turn);
        assert!(!*threads.approvals_disabled().borrow());
        while rejoined
            .next()
            .await
            .is_some_and(|event| !matches!(&*event, TurnEvent::ApprovalsForTurn { .. }))
        {}
        let third = review(&tx, 3);
        assert!(matches!(
            &*window.next().await.unwrap(),
            TurnEvent::Permission {
                automatic: true,
                ..
            }
        ));
        resolved(&mut window, approval(3), true).await;
        assert!(third.await.unwrap());

        let other_key = key("other", "turn");
        let mut other_window = threads.resume(&other_key, 0).unwrap();
        let decision = review(&other, 1);
        assert!(matches!(
            &*other_window.next().await.unwrap(),
            TurnEvent::Permission {
                automatic: false,
                ..
            }
        ));
        other_window
            .decide(&other_key, approval(1), Decision::Deny)
            .await;
        assert!(!decision.await.unwrap());
        window.stop(&turn).await;
        while window.next().await.is_some() {}
        assert!(!window.status().approvals_for_turn);
        let (next_tx, _) = scripted_turn(
            &mut threads,
            TurnInput {
                thread: "chat".into(),
                id: "next".into(),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
        let next_key = key("chat", "next");
        let mut next = threads.resume(&next_key, 0).unwrap();
        let waiting = review(&next_tx, 1);
        assert!(matches!(
            &*next.next().await.unwrap(),
            TurnEvent::Permission {
                automatic: false,
                ..
            }
        ));
        assert!(!next.status().approvals_for_turn);
        next.stop(&next_key).await;
        assert!(!waiting.await.unwrap());
        threads.shutdown().await;
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn project_mutations_wait_only_for_that_projects_live_chats() {
    let (mut threads, _standalone, _) = running().await;
    for project in ["project-a", "project-b", "project-A", ""] {
        assert!(!threads.project_busy(project));
    }

    let mut project_a = Vec::new();
    for chat in ["first", "second"] {
        let (tx, _) = scripted_turn(
            &mut threads,
            TurnInput {
                thread: chat.into(),
                id: "turn".into(),
                project: Some("project-a".into()),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
        project_a.push(tx);
    }
    assert!(threads.project_busy("project-a"));
    assert!(!threads.project_busy("project-A"));
    assert!(!threads.project_busy("project-b"));

    let turn = key("first", "turn");
    let mut first = threads.resume(&turn, 0).unwrap();
    let decision = review(&project_a[0], 1);
    assert!(matches!(
        &*first.next().await.unwrap(),
        TurnEvent::Permission { .. }
    ));
    assert!(threads.project_busy("project-a"));
    assert!(!threads.project_busy("project-b"));
    first.decide(&turn, approval(1), Decision::Deny).await;
    assert!(!decision.await.unwrap());
    resolved(&mut first, approval(1), false).await;
    // Resolving a permission does not end the turn or release its project.
    assert!(threads.project_busy("project-a"));
    first.stop(&turn).await;
    assert!(first.next().await.unwrap().is_terminal());
    assert!(threads.project_busy("project-a"));

    let turn = key("second", "turn");
    let mut second = threads.resume(&turn, 0).unwrap();
    second.stop(&turn).await;
    assert!(second.next().await.unwrap().is_terminal());
    assert!(!threads.project_busy("project-a"));
    assert!(!threads.project_busy("project-b"));
    // Completed project chats remain available, while the unrelated chat runs.
    assert!(threads.resume(&key("first", "turn"), 0).is_some());
    assert_eq!(threads.active(), [key("chat", "turn")]);
    threads.shutdown().await;
}

#[tokio::test]
async fn admission_is_per_chat_and_a_rejected_start_keeps_its_replay() {
    let mut threads = Threads::memory();
    let a = key("A", "same-id");
    let b = key("B", "same-id");
    for turn in [&a, &b] {
        scripted_turn(
            &mut threads,
            TurnInput {
                thread: turn.thread.clone(),
                id: turn.id.clone(),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
    }
    let mut first = threads.resume(&a, 0).unwrap();
    let mut second = threads.resume(&b, 0).unwrap();
    assert_ne!(threads.active(), []);
    assert!(start(&mut threads, key("A", "next")).await.is_err());
    assert!(threads.resume(&a, 0).is_some());
    assert!(threads.resume(&b, 0).is_some());
    first.stop(&a).await;
    second.stop(&b).await;
    assert!(matches!(
        &*first.next().await.unwrap(),
        TurnEvent::Stopped { .. }
    ));
    assert!(matches!(
        &*second.next().await.unwrap(),
        TurnEvent::Stopped { .. }
    ));
    assert!(start(&mut threads, a.clone()).await.is_err());
    assert!(threads.resume(&a, 0).is_some());
    // A rejected id was never admitted; it remains usable after A finishes.
    let _next = start(&mut threads, key("A", "next")).await.unwrap();
    assert!(threads.resume(&a, 0).is_none());
    assert!(threads.resume(&b, 0).is_some());
    threads.shutdown().await;
}

async fn another_turn(threads: &mut Threads) -> (mpsc::Sender<Activity>, mpsc::Receiver<Steering>) {
    scripted_turn(
        threads,
        TurnInput {
            thread: "other".into(),
            id: "turn".into(),
            ..TurnInput::default()
        },
        |_| pending(),
    )
    .await
}

#[tokio::test]
async fn active_capacity_does_not_limit_retained_chats_or_consume_rejected_ids() {
    let mut threads = Threads::memory();
    // Completed conversations may exceed the active capacity.
    for i in 0..=MAX_RECOVERED_CHATS {
        let mut turn = start(&mut threads, key(&format!("completed-{i}"), "old"))
            .await
            .unwrap();
        turn.next().await.unwrap();
    }
    for i in 0..MAX_RECOVERED_CHATS {
        scripted_turn(
            &mut threads,
            TurnInput {
                thread: format!("active-{i}"),
                id: "running".into(),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
    }
    assert!(matches!(
        start(&mut threads, key("active-0", "next")).await,
        Err("Wait for this reply or stop it first.")
    ));
    assert!(
        start(&mut threads, key("completed-0", "old"))
            .await
            .is_err()
    );
    assert!(matches!(
        start(&mut threads, key("completed-0", "next")).await,
        Err("64 chats are already running. Stop a reply or wait for one to finish.")
    ));
    assert!(threads.resume(&key("completed-0", "old"), 0).is_some());
    let stopped = key("active-0", "running");
    let mut first = threads.resume(&stopped, 0).unwrap();
    first.stop(&stopped).await;
    first.next().await.unwrap();
    assert!(matches!(
        start(&mut threads, key("completed-0", "old")).await,
        Err("This request has already been submitted.")
    ));
    let _accepted = start(&mut threads, key("completed-0", "next"))
        .await
        .unwrap();
    assert!(threads.resume(&key("completed-0", "old"), 0).is_none());
    assert!(threads.resume(&key("completed-1", "old"), 0).is_some());
    threads.shutdown().await;
}

#[tokio::test]
async fn simultaneous_chats_keep_reviews_steering_and_stop_independent() {
    timeout(Duration::from_secs(2), async {
        let (mut threads, tx, mut input) = running().await;
        let (other_tx, mut other_input) = another_turn(&mut threads).await;
        let a = key("chat", "turn");
        let b = key("other", "turn");
        let mut first = threads.resume(&a, 0).unwrap();
        let mut second = threads.resume(&b, 0).unwrap();
        let first_review = review(&tx, 1);
        let mut second_review = review(&other_tx, 1);
        first.next().await.unwrap();
        second.next().await.unwrap();
        assert!(!threads.forget("chat").await);
        assert!(!threads.forget("other").await);

        first.stop(&b).await;
        first.decide(&b, approval(1), Decision::Once).await;
        assert!(
            first
                .steer(&b, "s".into(), "wrong chat".into())
                .await
                .is_err()
        );
        first.steer(&a, "s".into(), "A only".into()).await.unwrap();
        assert_eq!(input.recv().await.unwrap().text(), "A only");
        assert!(other_input.try_recv().is_err());
        first.decide(&a, approval(1), Decision::Once).await;
        assert!(first_review.await.unwrap());
        resolved(&mut first, approval(1), true).await;
        assert!(second_review.try_recv().is_err());

        first.stop(&a).await;
        assert!(matches!(
            &*first.next().await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert_ne!(threads.active(), []);
        assert!(threads.forget("chat").await);
        assert!(threads.resume(&a, 0).is_none());
        assert_eq!(second.status().approval, Some(approval(1)));
        // B still admits input and can resolve its own outstanding request.
        second.steer(&b, "s".into(), "B only".into()).await.unwrap();
        assert_eq!(other_input.recv().await.unwrap().text(), "B only");
        second.decide(&b, approval(1), Decision::Deny).await;
        assert!(!second_review.await.unwrap());
        resolved(&mut second, approval(1), false).await;
        threads.shutdown().await;
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn reconnect_keeps_each_cursor_review_and_follow_up_writer_separate() {
    let (mut threads, tx, _) = running().await;
    let (other_tx, _) = another_turn(&mut threads).await;
    let a = key("chat", "turn");
    let b = key("other", "turn");
    let mut first = threads.resume(&a, 0).unwrap();
    let mut second = threads.resume(&b, 0).unwrap();
    let old_a_writer = first.follow_up_writer();
    let b_writer = second.follow_up_writer();
    old_a_writer.remember(&a, "A draft".into(), None);
    b_writer.remember(&b, "B draft".into(), None);
    let a_review = review(&tx, 1);
    let b_review = review(&other_tx, 2);
    let a_event = first.next().await.unwrap();
    let b_event = second.next().await.unwrap();
    drop((first, second));

    let a_replay = threads.resume(&a, 1).unwrap();
    let mut b_replay = threads.resume(&b, 0).unwrap();
    assert_eq!(a_replay.status().approval, Some(approval(1)));
    assert_eq!(b_replay.status().approval, Some(approval(2)));
    assert_eq!(
        serde_json::to_value(&*b_event).unwrap(),
        serde_json::to_value(&*b_replay.next().await.unwrap()).unwrap()
    );
    assert_eq!(
        serde_json::to_value(&*a_event).unwrap(),
        serde_json::to_value(&*threads.resume(&a, 0).unwrap().next().await.unwrap()).unwrap()
    );
    let new_a_writer = a_replay.follow_up_writer();
    old_a_writer.remember(&a, "stale A".into(), None);
    b_writer.remember(&b, "current B".into(), None);
    assert_eq!(a_replay.restore_with_status().1.follow_up, "A draft");
    assert_eq!(b_replay.restore_with_status().1.follow_up, "current B");
    new_a_writer.remember(&a, "current A".into(), None);
    assert_eq!(a_replay.restore_with_status().1.follow_up, "current A");
    assert_eq!(b_replay.restore_with_status().1.follow_up, "current B");
    threads.shutdown().await;
    assert!(!a_review.await.unwrap());
    assert!(!b_review.await.unwrap());
}

#[tokio::test]
async fn shutting_down_or_dropping_the_registry_cleans_up_every_chat() {
    for graceful in [true, false] {
        let (mut threads, tx, _) = running().await;
        let (other_tx, _) = another_turn(&mut threads).await;
        let mut first = threads.resume(&key("chat", "turn"), 0).unwrap();
        let mut second = threads.resume(&key("other", "turn"), 0).unwrap();
        let a_review = review(&tx, 1);
        let b_review = review(&other_tx, 1);
        first.next().await.unwrap();
        second.next().await.unwrap();
        if graceful {
            timeout(Duration::from_secs(2), threads.shutdown())
                .await
                .unwrap();
            assert_eq!(threads.active(), []);
            assert!(threads.resume(&key("chat", "turn"), 0).is_none());
            assert!(threads.resume(&key("other", "turn"), 0).is_none());
        }
        drop(threads);
        timeout(Duration::from_secs(2), async {
            tx.closed().await;
            other_tx.closed().await;
        })
        .await
        .unwrap();
        if graceful {
            assert_eq!(a_review.await, Ok(false));
            assert_eq!(b_review.await, Ok(false));
        } else {
            assert!(a_review.await.is_err());
            assert!(b_review.await.is_err());
        }
        assert!(first.next().await.is_none());
        assert!(second.next().await.is_none());
    }
}

fn review(tx: &mpsc::Sender<Activity>, step: u32) -> oneshot::Receiver<bool> {
    request(tx, approval(step))
}

fn request(tx: &mpsc::Sender<Activity>, key: ApprovalKey) -> oneshot::Receiver<bool> {
    let (decision, wait) = oneshot::channel();
    tx.try_send(Activity::Review {
        step: key.step,
        request: key.request,
        permission: PermissionRequest {
            action: "fixture.publish".into(),
            target: "example:destination".into(),
            details: vec![("Description".into(), "Plugin supplied details".into())],
        },
        decision,
    })
    .unwrap();
    wait
}

async fn resolved(window: &mut Subscription, key: ApprovalKey, approved: bool) {
    assert!(
        matches!(&*window.next().await.unwrap(), TurnEvent::PermissionResolved {
        step, request, approved: actual, ..
    } if *step == key.step && *request == key.request && *actual == approved)
    );
}

#[tokio::test(start_paused = true)]
async fn a_missed_terminal_excludes_time_spent_waiting_for_delivery() {
    for stop in [false, true] {
        let (finish, done) = oneshot::channel();
        let (mut threads, _tx, _input) = running_with(|_| async { done.await.unwrap() }).await;
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        let row = queued("q", "Unconsumed");
        window
            .follow_up_writer()
            .remember(&turn, String::new(), Some(vec![row.clone()]));
        window.steer(&turn, row.id, row.text).await.unwrap();
        tokio::time::advance(Duration::from_millis(345_678)).await;
        let (status, live) = window.restore_with_status();
        assert_eq!(status.through, 0);
        assert_eq!(status.steering.as_deref(), Some("q"));
        assert_eq!(live.steering, status.steering);
        assert_eq!(live.elapsed_ms, 345_678);
        if stop {
            window.stop(&turn).await;
        } else {
            finish
                .send(Ok(Answer {
                    text: "Complete".into(),
                    completion: assistant_chat::Completion::Complete,
                    tokens: None,
                    window: None,
                }))
                .unwrap();
        }
        // The socket took the frame but the window never received it.
        let terminal = window.next().await.unwrap();
        drop(window);
        tokio::time::advance(Duration::from_secs(600)).await;
        let mut reloaded = threads.resume(&turn, 0).unwrap();
        let (status, restored) = reloaded.restore_with_status();
        assert_eq!((status.through, status.approval), (1, None));
        assert_eq!((status.steering, restored.steering), (None, None));
        assert_eq!(restored.queue, live.queue);
        assert_eq!(restored.elapsed_ms, live.elapsed_ms);
        let replay = reloaded.next().await.unwrap();
        assert_eq!(
            serde_json::to_value(&*terminal).unwrap(),
            serde_json::to_value(&*replay).unwrap()
        );
        if stop {
            assert!(matches!(&*replay, TurnEvent::Stopped { .. }));
        } else {
            assert!(matches!(&*replay, TurnEvent::Answer(answer) if answer.elapsed_ms == 345_678));
        }
        threads.shutdown().await;
    }
}

#[tokio::test]
async fn reconnect_only_answers_the_question_this_subscription_has_seen() {
    timeout(Duration::from_secs(2), async {
        let (mut threads, tx, _) = running().await;
        let turn = key("chat", "turn");
        let mut original = threads.resume(&turn, 0).unwrap();
        original
            .decide(&turn, approval(1), Decision::DisableApprovals)
            .await;
        let first = review(&tx, 1);
        assert!(
            matches!(&*original.next().await.unwrap(), TurnEvent::Permission {
            step: 1, request: 1, action, target, details, automatic: false, ..
        } if action == "fixture.publish" && target == "example:destination" && details.len() == 1)
        );
        drop(original);
        let mut resumed = threads.resume(&turn, 1).unwrap();
        assert_eq!(resumed.status().approval, Some(approval(1)));
        threads
            .resume(&turn, 0)
            .unwrap()
            .decide(&turn, approval(1), Decision::DisableApprovals)
            .await;
        resumed
            .decide(
                &key("other", "turn"),
                approval(1),
                Decision::DisableApprovals,
            )
            .await;
        resumed
            .decide(&turn, approval(2), Decision::DisableApprovals)
            .await;
        resumed.decide(&turn, approval(1), Decision::Once).await;
        assert!(first.await.unwrap());
        resolved(&mut resumed, approval(1), true).await;
        assert!(!*threads.approvals_disabled().borrow());
        // A second question in the same invocation has an independent identity.
        let second_key = ApprovalKey {
            step: 1,
            request: 2,
        };
        let mut second = request(&tx, second_key);
        assert!(matches!(
            &*resumed.next().await.unwrap(),
            TurnEvent::Permission {
                request: 2,
                automatic: false,
                ..
            }
        ));
        resumed
            .decide(&turn, approval(1), Decision::DisableApprovals)
            .await;
        assert!(second.try_recv().is_err());
        resumed.decide(&turn, second_key, Decision::Deny).await;
        assert!(!second.await.unwrap());
        resolved(&mut resumed, second_key, false).await;
        assert!(!*threads.approvals_disabled().borrow());
        threads.shutdown().await;
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn disabling_review_resolves_pending_and_future_questions_until_restart() {
    timeout(Duration::from_secs(2), async {
        let (mut first, tx, _) = running().await;
        let (other_tx, _) = scripted_turn(
            &mut first,
            TurnInput {
                thread: "other".into(),
                id: "turn".into(),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
        let turn = key("chat", "turn");
        let other = key("other", "turn");
        let mut window = first.resume(&turn, 0).unwrap();
        let mut observer = first.approvals_disabled();
        let mut other_window = first.resume(&other, 0).unwrap();
        let decision = review(&tx, 1);
        let other_decision = review(&other_tx, 1);
        window.next().await.unwrap();
        other_window.next().await.unwrap();
        window
            .decide(&turn, approval(1), Decision::DisableApprovals)
            .await;
        assert!(decision.await.unwrap());
        assert!(other_decision.await.unwrap());
        observer.changed().await.unwrap();
        assert!(*observer.borrow_and_update());
        resolved(&mut window, approval(1), true).await;
        resolved(&mut other_window, approval(1), true).await;
        let next = review(&other_tx, 2);
        assert!(next.await.unwrap());
        assert!(matches!(
            &*other_window.next().await.unwrap(),
            TurnEvent::Permission {
                automatic: true,
                ..
            }
        ));
        resolved(&mut other_window, approval(2), true).await;
        assert_eq!(other_window.status().approval, None);
        // Mode belongs to the application registry, not a turn or socket.
        first.shutdown().await;
        assert!(*first.approvals_disabled().borrow());
        assert!(!*Threads::memory().approvals_disabled().borrow());
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn abandoned_question_cannot_disable_review_and_stop_denies_pending() {
    timeout(Duration::from_secs(2), async {
        let (mut threads, tx, _) = running().await;
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        let abandoned = review(&tx, 1);
        window.next().await.unwrap();
        drop(abandoned);
        window
            .decide(&turn, approval(1), Decision::DisableApprovals)
            .await;
        resolved(&mut window, approval(1), false).await;
        assert!(!*threads.approvals_disabled().borrow());
        let pending = review(&tx, 2);
        window.next().await.unwrap();
        window.stop(&turn).await;
        assert!(!pending.await.unwrap());
        resolved(&mut window, approval(2), false).await;
        assert!(matches!(
            &*window.next().await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert_eq!(window.status().approval, None);
        threads.shutdown().await;
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn enabling_already_enabled_review_is_inert_even_with_live_work() {
    let (mut threads, tx, _) = running().await;
    let turn = key("chat", "turn");
    let mut window = threads.resume(&turn, 0).unwrap();
    let mut observer = threads.approvals_disabled();
    let mut decision = review(&tx, 1);
    window.next().await.unwrap();
    for _ in 0..2 {
        assert_eq!(threads.enable_approvals(), Ok(()));
        assert!(!observer.has_changed().unwrap());
        assert!(!*observer.borrow_and_update());
        assert_eq!(threads.active(), std::slice::from_ref(&turn));
        assert_eq!(window.status().approval, Some(approval(1)));
        assert_eq!(
            decision.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        );
    }
    threads.shutdown().await;
    assert_eq!(decision.await, Ok(false));
}

#[tokio::test]
async fn enabling_review_requires_every_chat_idle_and_preserves_history_and_queue() {
    timeout(Duration::from_secs(2), async {
        let (mut threads, tx, _) = running().await;
        let (other_tx, _) = scripted_turn(
            &mut threads,
            TurnInput {
                thread: "other".into(),
                id: "other-turn".into(),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
        let turn = key("chat", "turn");
        let other = key("other", "other-turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        let mut other_window = threads.resume(&other, 0).unwrap();
        let mut observer = threads.approvals_disabled();
        let decision = review(&tx, 1);
        window.next().await.unwrap();
        window
            .decide(&turn, approval(1), Decision::DisableApprovals)
            .await;
        assert!(decision.await.unwrap());
        observer.changed().await.unwrap();
        assert!(*observer.borrow_and_update());
        let waiting = vec![queued("waiting", "Keep this queued instruction")];
        window
            .follow_up_writer()
            .remember(&turn, "Keep newer text".into(), Some(waiting));
        assert!(threads.enable_approvals().is_err());
        window.stop(&turn).await;
        while window.next().await.is_some() {}
        assert!(
            threads.enable_approvals().is_err(),
            "another chat is still live"
        );
        let another = review(&other_tx, 1);
        assert!(another.await.unwrap(), "rejection keeps the existing mode");
        other_window.stop(&other).await;
        while other_window.next().await.is_some() {}
        assert_eq!(threads.active(), [] as [TurnKey; 0]);
        // A window can observe idle and then lose the race to another admission.
        let late = key("late", "late-turn");
        scripted_turn(
            &mut threads,
            TurnInput {
                thread: late.thread.clone(),
                id: late.id.clone(),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
        assert!(threads.enable_approvals().is_err());
        assert!(*observer.borrow());
        let mut late_window = threads.resume(&late, 0).unwrap();
        late_window.stop(&late).await;
        while late_window.next().await.is_some() {}
        let before = serde_json::to_value(window.restore_with_status().1).unwrap();
        let through = window.status().through;
        assert_eq!(threads.enable_approvals(), Ok(()));
        observer.changed().await.unwrap();
        assert!(!*observer.borrow_and_update());
        assert_eq!(threads.enable_approvals(), Ok(()));
        assert!(!observer.has_changed().unwrap());
        assert_eq!(window.status().through, through);
        assert_eq!(
            serde_json::to_value(window.restore_with_status().1).unwrap(),
            before
        );
        assert!(threads.contains("chat") && threads.contains("other"));

        let (next_tx, _) = scripted_turn(
            &mut threads,
            TurnInput {
                thread: "chat".into(),
                id: "next".into(),
                ..TurnInput::default()
            },
            |_| pending(),
        )
        .await;
        let next = key("chat", "next");
        let mut next_window = threads.resume(&next, 0).unwrap();
        let mut next_decision = review(&next_tx, 1);
        assert!(matches!(
            &*next_window.next().await.unwrap(),
            TurnEvent::Permission {
                automatic: false,
                ..
            }
        ));
        assert_eq!(
            next_decision.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        );
        next_window.decide(&next, approval(1), Decision::Deny).await;
        assert!(!next_decision.await.unwrap());
        threads.shutdown().await;
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn queued_stop_prevents_effects_even_when_approval_is_queued_first() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    for (stop_first, choice) in [
        (true, Decision::Once),
        (false, Decision::Once),
        (true, Decision::Turn),
        (false, Decision::Turn),
    ] {
        let effects = Arc::new(AtomicUsize::new(0));
        let observed = Arc::clone(&effects);
        let (mut threads, _, _) = running_with(move |tx| async move {
            if review(&tx, 1).await.unwrap_or(false) {
                observed.fetch_add(1, Ordering::SeqCst);
            }
            pending().await
        })
        .await;
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        window.next().await.unwrap();
        let decision = Control::Decide {
            key: approval(1),
            decision: choice,
        };
        let commands = if stop_first {
            [Control::Stop, decision]
        } else {
            [decision, Control::Stop]
        };
        for command in commands {
            window.control.try_send(command).unwrap();
        }
        while window.next().await.is_some() {}
        assert_eq!(effects.load(Ordering::SeqCst), 0);
        assert_eq!(window.status().approval, None);
        assert!(!window.status().approvals_for_turn);
        threads.shutdown().await;
    }
}

#[tokio::test]
async fn replay_retains_results_without_reopening_resolved_questions() {
    timeout(Duration::from_secs(2), async {
        let (mut threads, tx, _) = running().await;
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        tx.send(Activity::ToolStarted { step: 1, name: "Unfamiliar".into(), committed: oneshot::channel().0 }).await.unwrap();
        assert!(matches!(&*window.next().await.unwrap(), TurnEvent::ToolStarted { name, .. } if name == "Unfamiliar"));
        let first = review(&tx, 1);
        window.next().await.unwrap();
        window.decide(&turn, approval(1), Decision::Once).await;
        assert!(first.await.unwrap());
        resolved(&mut window, approval(1), true).await;
        tx.send(Activity::Started { step: 1 }).await.unwrap();
        window.next().await.unwrap();
        let second = review(&tx, 2);
        window.next().await.unwrap();
        drop(window);
        let mut replay = threads.resume(&turn, 0).unwrap();
        assert_eq!((replay.status().through, replay.status().approval), (5, Some(approval(2))));
        assert_eq!(replay.restore_with_status().1.input.prompt, "Inspect my copy");
        for _ in 0..5 {
            assert!(!replay.cursor.can_decide(approval(1)));
            assert!(!replay.cursor.can_decide(approval(2)));
            replay.next().await.unwrap();
        }
        replay.decide(&turn, approval(1), Decision::DisableApprovals).await;
        replay.decide(&turn, approval(2), Decision::Deny).await;
        assert!(!second.await.unwrap());
        resolved(&mut replay, approval(2), false).await;
        assert!(!*threads.approvals_disabled().borrow());
        threads.shutdown().await;
    }).await.unwrap();
}

#[tokio::test]
async fn shutdown_releases_the_pending_review_and_waits_for_task_cleanup() {
    let (mut threads, tx, _) = running().await;
    let turn = key("chat", "turn");
    let mut window = threads.resume(&turn, 0).unwrap();
    let mut decision = review(&tx, 1);
    window.next().await.unwrap();
    timeout(Duration::from_secs(2), threads.shutdown())
        .await
        .unwrap();
    assert!(tx.is_closed());
    assert_eq!(decision.try_recv(), Ok(false));
    assert!(threads.resume(&turn, 0).is_none());
    assert_eq!(window.status().approval, None);
    // Registry shutdown releases the journal even if a window retains its cursor.
    assert!(window.next().await.is_none());
}

#[tokio::test]
async fn losing_the_task_cannot_strand_a_window_on_an_unanswerable_review() {
    let (threads, tx, _) = running().await;
    let turn = key("chat", "turn");
    let mut window = threads.resume(&turn, 0).unwrap();
    let decision = review(&tx, 1);
    window.next().await.unwrap();
    threads.entries["chat"]
        .latest
        .as_ref()
        .unwrap()
        .task
        .as_ref()
        .unwrap()
        .abort();
    timeout(Duration::from_secs(2), tx.closed()).await.unwrap();
    assert!(decision.await.is_err());
    assert!(window.next().await.is_none());
    assert_eq!(threads.active(), []);
    assert!(threads.resume(&turn, 1).is_none());
}

#[tokio::test]
async fn steering_preserves_the_review_and_only_consumed_input_replays() {
    let (mut threads, tx, mut input) = running().await;
    let turn = key("chat", "turn");
    let mut original = threads.resume(&turn, 0).unwrap();
    let mut decision = review(&tx, 1);
    original.next().await.unwrap();
    let mut queue = vec![
        queued("other", "  Be brief.\n"),
        queued("msg", "  Be brief.\n"),
    ];
    let original_writer = original.follow_up_writer();
    original_writer.remember(&turn, "draft".into(), Some(queue.clone()));
    assert_eq!(original.restore_with_status().1.steering, None);
    original
        .steer(&turn, "msg".into(), "  Be brief.\n".into())
        .await
        .unwrap();
    assert_eq!(
        decision.try_recv(),
        Err(oneshot::error::TryRecvError::Empty)
    );
    assert!(threads.resume(&turn, 2).is_none());
    drop(original);

    let resumed = threads.resume(&turn, 1).unwrap();
    assert_eq!(resumed.status().approval, Some(approval(1)));
    assert_eq!(resumed.status().steering.as_deref(), Some("msg"));
    assert_eq!(
        resumed.restore_with_status().1.steering.as_deref(),
        Some("msg")
    );
    queue.reverse();
    let resumed_writer = resumed.follow_up_writer();
    resumed_writer.remember(&turn, "edited draft".into(), Some(queue.clone()));
    assert!(
        resumed
            .steer(&turn, "msg".into(), "different".into())
            .await
            .is_err()
    );
    resumed.decide(&turn, approval(1), Decision::Deny).await;
    assert!(!decision.await.unwrap());
    drop(resumed);

    let (request, text) = input.try_recv().unwrap().into_parts();
    assert!(input.try_recv().is_err());
    tx.try_send(Activity::Steered {
        request,
        text,
        committed: oneshot::channel().0,
    })
    .unwrap();
    let mut replay = threads.resume(&turn, 2).unwrap();
    assert!(matches!(
        &*replay.next().await.unwrap(),
        TurnEvent::Steered { id, request, text }
            if id == "turn" && request == "msg" && text == "  Be brief.\n"
    ));
    // If the window missed Steered, a reload can still identify the exact
    // consumed row until the window confirms its removal.
    let restored = threads.resume(&turn, 0).unwrap().restore_with_status().1;
    assert_eq!(restored.queue, queue);
    assert_eq!(restored.steering.as_deref(), Some("msg"));
    queue.remove(0);
    let replay_writer = replay.follow_up_writer();
    replay_writer.remember(&turn, restored.follow_up, Some(queue));
    assert_eq!(replay.restore_with_status().1.steering, None);
    let mut caught_up = threads.resume(&turn, 3).unwrap();
    caught_up.stop(&turn).await;
    assert!(matches!(
        &*caught_up.next().await.unwrap(),
        TurnEvent::Stopped { .. }
    ));
    threads.shutdown().await;
}

#[tokio::test(flavor = "current_thread")]
async fn late_steering_admission_survives_a_lost_queue_snapshot() {
    use std::task::{Context, Waker};

    let (mut threads, tx, mut input) = running().await;
    let turn = key("chat", "turn");
    let mut original = threads.resume(&turn, 0).unwrap();
    let decision = review(&tx, 1);
    original.next().await.unwrap();
    let first = queued("a", "same");
    let second = queued("b", "same");
    let original_writer = original.follow_up_writer();
    original_writer.remember(&turn, String::new(), Some(vec![first.clone()]));
    // Queue the command, then lose the window before the actor can admit
    // it. The missing queue edit arrives only after the reconnect.
    {
        let mut steer =
            std::pin::pin!(original.steer(&turn, second.id.clone(), second.text.clone()));
        assert!(
            steer
                .as_mut()
                .poll(&mut Context::from_waker(Waker::noop()))
                .is_pending()
        );
    }
    drop(original);
    let resumed = threads.resume(&turn, 1).unwrap();
    let (status, saved) = resumed.restore_with_status();
    assert_eq!((status.through, status.approval), (1, Some(approval(1))));
    assert_eq!((status.steering, saved.steering), (None, None));
    let accepted = timeout(Duration::from_secs(2), input.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(accepted.request(), "b");
    let (status, saved) = resumed.restore_with_status();
    assert_eq!(status.steering.as_deref(), Some("b"));
    assert_eq!((status.through, status.approval), (1, Some(approval(1))));
    assert_eq!(saved.steering, None);

    let resumed_writer = resumed.follow_up_writer();
    resumed_writer.remember(&turn, "draft".into(), Some(vec![first, second]));
    let mut reload = threads.resume(&turn, 0).unwrap();
    let (status, saved) = reload.restore_with_status();
    assert_eq!((status.through, status.approval), (1, Some(approval(1))));
    assert_eq!(status.steering.as_deref(), Some("b"));
    assert_eq!(saved.steering, status.steering);
    assert!(input.try_recv().is_err());
    reload.next().await.unwrap();
    reload.decide(&turn, approval(1), Decision::Deny).await;
    assert!(!decision.await.unwrap());
    resolved(&mut reload, approval(1), false).await;
    let (request, text) = accepted.into_parts();
    tx.try_send(Activity::Steered {
        request,
        text,
        committed: oneshot::channel().0,
    })
    .unwrap();
    assert!(
        matches!(&*reload.next().await.unwrap(), TurnEvent::Steered { request, .. } if request == "b")
    );
    threads.shutdown().await;
}

#[tokio::test]
async fn a_steering_marker_requires_the_exact_accepted_row() {
    let (mut threads, _tx, input) = running().await;
    let turn = key("chat", "turn");
    let window = threads.resume(&turn, 0).unwrap();
    let mut queue = vec![queued("a", "same"), queued("b", "same")];
    let window_writer = window.follow_up_writer();
    window_writer.remember(&turn, String::new(), Some(queue.clone()));
    window
        .steer(&turn, "a".into(), "different".into())
        .await
        .unwrap();
    window
        .steer(&turn, "other".into(), "same".into())
        .await
        .unwrap();
    assert!(
        window
            .steer(&turn, "a".into(), "same".into())
            .await
            .is_err()
    );
    assert_eq!(window.restore_with_status().1.steering, None);
    assert_eq!(window.status().steering.as_deref(), Some("other"));
    window
        .steer(&turn, "b".into(), "same".into())
        .await
        .unwrap();
    window_writer.remember(&turn, "draft".into(), None);
    assert_eq!(
        window.restore_with_status().1.steering.as_deref(),
        Some("b")
    );
    queue[1].text = "edited".into();
    window_writer.remember(&turn, "draft".into(), Some(queue));
    assert_eq!(window.restore_with_status().1.steering, None);
    assert_eq!(window.status().steering.as_deref(), Some("b"));
    drop(input);
    threads.shutdown().await;
}

#[tokio::test]
async fn steering_budget_counts_unique_accepted_messages_across_subscriptions() {
    let (mut threads, _tx, mut input) = running().await;
    let turn = key("chat", "turn");
    let window = threads.resume(&turn, 0).unwrap();
    for (target, request, text) in [
        (key("other", "turn"), "a".into(), "test".into()),
        (key("chat", "old"), "a".into(), "test".into()),
        (turn.clone(), String::new(), "test".into()),
        (turn.clone(), "a".repeat(65), "test".into()),
        (turn.clone(), "a".into(), " \n ".into()),
        (turn.clone(), "a".into(), "β".repeat(32 * 1024 + 1)),
    ] {
        assert!(window.steer(&target, request, text).await.is_err());
    }
    assert!(input.try_recv().is_err());
    for index in 0..Steering::LIMIT {
        let window = threads.resume(&turn, 0).unwrap();
        let request = format!("{index:064}");
        window
            .steer(&turn, request.clone(), "β".repeat(32 * 1024))
            .await
            .unwrap();
        assert_eq!(input.try_recv().unwrap().request(), request);
    }
    assert!(
        window
            .steer(&turn, "extra".into(), "test".into())
            .await
            .is_err()
    );
    assert!(input.try_recv().is_err());
    threads.shutdown().await;
}

#[tokio::test]
async fn stop_rejects_racing_messages_and_never_confirms_unconsumed_input() {
    let (threads, _tx, _input) = running().await;
    let turn = key("chat", "turn");
    let mut window = threads.resume(&turn, 0).unwrap();
    let queue = vec![queued("first", "queued"), queued("next", "late")];
    let window_writer = window.follow_up_writer();
    window_writer.remember(&turn, "draft".into(), Some(queue.clone()));
    window
        .steer(&turn, "first".into(), "queued".into())
        .await
        .unwrap();
    window.stop(&turn).await;
    assert_eq!(
        window.steer(&turn, "next".into(), "late".into()).await,
        Err(TURN_ENDED)
    );
    assert!(matches!(
        &*window.next().await.unwrap(),
        TurnEvent::Stopped { .. }
    ));
    let replay = threads.resume(&turn, 0).unwrap();
    let saved = replay.restore_with_status().1;
    assert_eq!(saved.queue, queue);
    assert_eq!(saved.steering, None);
    assert_eq!(replay.status().steering, None);
    assert_eq!(saved.follow_up, "draft");
    assert_eq!(replay.status().through, 1);
    assert_eq!(
        replay.steer(&turn, "next".into(), "late".into()).await,
        Err(TURN_ENDED)
    );
}

#[tokio::test(flavor = "current_thread")]
async fn late_follow_up_cannot_overwrite_a_newer_socket_edit() {
    let (mut threads, tx, mut input) = running().await;
    let turn = key("chat", "turn");
    let mut original = threads.resume(&turn, 0).unwrap();
    let mut decision = review(&tx, 1);
    original.next().await.unwrap();
    let row = queued("first", "Withdraw this message");
    let original_writer = original.follow_up_writer();
    original_writer.remember(&turn, "original".into(), Some(vec![row.clone()]));

    let mut resumed = threads.resume(&turn, 0).unwrap();
    let resumed_writer = resumed.follow_up_writer();
    // Once a window has its snapshot, the old socket must not change it
    // even before the first keystroke in the new one.
    original_writer.remember(&turn, "in transit".into(), Some(vec![]));
    let snapshot = resumed.restore_with_status().1;
    assert_eq!(snapshot.follow_up, "original");
    assert_eq!(snapshot.queue, std::slice::from_ref(&row));
    resumed.next().await.unwrap();
    resumed_writer.remember(&turn, "edited after reload".into(), Some(vec![]));
    // The old socket's pending write arrives after the new window's edit.
    original_writer.remember(&turn, "stale".into(), Some(vec![row]));
    drop(original);
    drop(resumed);

    let second_reload = threads.resume(&turn, 0).unwrap();
    let state = second_reload.restore_with_status().1;
    assert_eq!(second_reload.status().approval, Some(approval(1)));
    assert!(decision.try_recv().is_err());
    assert!(input.try_recv().is_err());
    assert_eq!(
        (state.follow_up.as_str(), state.queue.len()),
        ("edited after reload", 0)
    );
    threads.shutdown().await;
}

#[tokio::test]
async fn reading_a_snapshot_does_not_claim_the_composer() {
    let (mut threads, _tx, mut input) = running().await;
    let turn = key("chat", "turn");
    let window = threads.resume(&turn, 0).unwrap();
    let writer = window.follow_up_writer();
    let observer = threads.resume(&turn, 0).unwrap();
    let (status, saved) = observer.restore_with_status();
    assert_eq!(status.through, 0);
    assert_eq!(saved.follow_up, "");
    writer.remember(&turn, "first".into(), None);
    assert_eq!(observer.restore_with_status().1.follow_up, "first");

    // A second claim on the original subscription still replaces the writer.
    let replacement = window.follow_up_writer();
    replacement.remember(&turn, "second".into(), None);
    drop(replacement);
    writer.remember(&turn, "late".into(), None);
    assert_eq!(observer.restore_with_status().1.follow_up, "second");
    assert!(input.try_recv().is_err());
    threads.shutdown().await;
}

#[tokio::test]
async fn a_socket_writer_does_not_keep_a_deleted_turn_or_follow_a_reused_key() {
    let mut threads = Threads::memory();
    let turn = key("chat", "one");
    let mut first = start(&mut threads, turn.clone()).await.unwrap();
    let saved = Arc::downgrade(&first.follow_up);
    let old = first.follow_up_writer();
    assert!(first.next().await.unwrap().is_terminal());
    drop(first);
    old.remember(&turn, "last edit".into(), None);
    assert_eq!(
        threads
            .resume(&turn, 0)
            .unwrap()
            .restore_with_status()
            .1
            .follow_up,
        "last edit"
    );
    assert!(threads.forget("chat").await);
    assert!(saved.upgrade().is_none());
    let next = start(&mut threads, turn.clone()).await.unwrap();
    old.remember(&turn, "stale edit".into(), None);
    assert_eq!(next.restore_with_status().1.follow_up, "");
    threads.shutdown().await;
}

#[tokio::test]
async fn queued_plugin_choice_survives_recovery_and_cannot_steer_another_selection() {
    let (mut threads, _activity, mut instructions) = running().await;
    let turn = key("chat", "turn");
    let window = threads.resume(&turn, 0).unwrap();
    let mut different = queued("next", "Without tools");
    different.plugins = Some(vec![]);
    window
        .follow_up_writer()
        .remember(&turn, "draft".into(), Some(vec![different.clone()]));
    assert!(
        window
            .steer(&turn, different.id.clone(), different.text.clone())
            .await
            .is_err()
    );
    assert!(instructions.try_recv().is_err());
    drop(window);
    let restored = threads.resume(&turn, 0).unwrap();
    assert_eq!(restored.restore_with_status().1.queue, vec![different]);
    let same = queued("same", "Current tools");
    restored
        .follow_up_writer()
        .remember(&turn, "draft".into(), Some(vec![same.clone()]));
    restored
        .steer(&turn, same.id.clone(), same.text.clone())
        .await
        .unwrap();
    assert_eq!(instructions.recv().await.unwrap().text(), same.text);
    assert_eq!(
        restored.restore_with_status().1.steering.as_deref(),
        Some("same")
    );
    threads.shutdown().await;
}

#[tokio::test]
async fn steering_selection_ignores_order_and_duplicates_but_recovers_the_exact_queued_row() {
    let mut threads = Threads::memory();
    let (_, mut instructions) = scripted_turn(
        &mut threads,
        TurnInput {
            thread: "chat".into(),
            id: "turn".into(),
            plugins: Some(vec!["one".into(), "two".into()]),
            ..TurnInput::default()
        },
        |_| pending(),
    )
    .await;
    let turn = key("chat", "turn");
    let window = threads.resume(&turn, 0).unwrap();
    let mut equivalent = queued("same", "Current selection");
    equivalent.plugins = Some(vec!["two".into(), "one".into(), "two".into()]);
    window
        .follow_up_writer()
        .remember(&turn, String::new(), Some(vec![equivalent.clone()]));
    window
        .steer(&turn, equivalent.id.clone(), equivalent.text.clone())
        .await
        .unwrap();
    assert_eq!(instructions.recv().await.unwrap().text(), equivalent.text);
    drop(window);
    let restored = threads.resume(&turn, 0).unwrap();
    assert_eq!(
        restored.restore_with_status().1.steering.as_deref(),
        Some("same")
    );
    assert_eq!(restored.restore_with_status().1.queue, vec![equivalent]);
    assert_eq!(
        restored.restore_with_status().1.input.plugins,
        Some(vec!["one".into(), "two".into()])
    );
    let mut different = queued("different", "Only one");
    different.plugins = Some(vec!["one".into()]);
    restored
        .follow_up_writer()
        .remember(&turn, String::new(), Some(vec![different.clone()]));
    assert!(
        restored
            .steer(&turn, different.id.clone(), different.text.clone())
            .await
            .is_err()
    );
    assert!(instructions.try_recv().is_err());
    assert_eq!(restored.restore_with_status().1.queue, vec![different]);
    threads.shutdown().await;
}

#[tokio::test]
async fn admission_projects_the_interruption_it_commits_before_new_work() {
    let mut threads = Threads::memory();
    scripted_turn(
        &mut threads,
        TurnInput {
            thread: "chat".into(),
            id: "lost".into(),
            ..TurnInput::default()
        },
        |_| pending(),
    )
    .await;
    let task = threads
        .entries
        .get_mut("chat")
        .unwrap()
        .latest
        .as_mut()
        .unwrap()
        .task
        .take()
        .unwrap();
    task.abort();
    let _ = task.await;
    assert_eq!(
        threads.heads.0.borrow().get("chat"),
        Some(&TerminalHead::Known(None))
    );
    let _next = start(&mut threads, key("chat", "next")).await.unwrap();
    assert_eq!(
        threads.heads.0.borrow().get("chat"),
        Some(&TerminalHead::Known(Some("lost".into())))
    );
    threads.shutdown().await;
}
