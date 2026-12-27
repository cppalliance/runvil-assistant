use std::future::pending;
use std::time::Duration;

use assistant_chat::{Catalog, Operation};
use assistant_protocol::Attachment;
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
        id: id.into(),
        text: text.into(),
    }
}

// Invalid input completes locally without opening a provider.
fn start(threads: &mut Threads, key: TurnKey) -> Result<Subscription, &'static str> {
    threads.start(
        TurnInput {
            thread: key.thread,
            id: key.id,
            ..TurnInput::default()
        },
        Catalog::default().settings(String::new(), None),
        Question::new(String::new()),
        PendingMessages::default(),
    )
}

#[tokio::test]
async fn only_the_latest_turn_replays_but_each_chat_remembers_all_submitted_ids() {
    let mut threads = Threads::default();
    let first = key("chat", "1");
    let second = key("chat", "2");
    let other = key("other", "1");
    assert!(threads.resume(&first, 0).is_none());
    for turn in [&first, &second, &other] {
        let mut subscription = start(&mut threads, turn.clone()).unwrap();
        assert!(matches!(
            &*subscription.next().await.unwrap(),
            TurnEvent::Failed { id, .. } if *id == turn.id
        ));
        assert!(subscription.next().await.is_none());
        let replay = threads.resume(turn, 0).unwrap();
        assert_eq!(replay.status().through, 1);
        let input = replay.restore().input;
        assert_eq!(input.thread, turn.thread);
        assert_eq!(input.id, turn.id);
        assert!(threads.resume(turn, 1).is_none());
        assert!(start(&mut threads, first.clone()).is_err());
    }
    assert!(threads.resume(&first, 0).is_none());
    assert!(threads.resume(&second, 0).is_none());
    assert!(threads.forget("chat"));
    assert!(threads.forget("chat"));
    assert!(threads.resume(&other, 0).is_some());
    assert!(start(&mut threads, first).is_ok());
    let chat = Arc::downgrade(&threads.entries["chat"].conversation);
    let idle = Arc::downgrade(&threads.entries["other"].conversation);
    threads.shutdown().await;
    assert!(chat.upgrade().is_none());
    assert!(idle.upgrade().is_none());
}

#[tokio::test]
async fn follow_up_is_bounded_and_stays_with_the_turn_after_a_missed_terminal() {
    let mut threads = Threads::default();
    let turn = key("chat", "1");
    let mut window = start(&mut threads, turn.clone()).unwrap();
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
    let saved = replay.restore();
    assert_eq!(saved.follow_up, limit);
    assert_eq!(saved.queue, queue);
    assert_eq!(saved.steering, None);
    assert_eq!(replay.status().through, 1);
    let other = threads.resume(&turn, 0).unwrap();
    let replay_writer = replay.follow_up_writer();
    replay_writer.remember(&turn, String::new(), Some(vec![]));
    assert_eq!(other.restore().follow_up, "");
    assert_eq!(other.restore().queue, []);

    let next = start(&mut threads, key("chat", "2")).unwrap();
    replay_writer.remember(&turn, "late edit".into(), Some(queue));
    assert_eq!(next.restore().follow_up, "");
    assert_eq!(next.restore().queue, []);
    threads.shutdown().await;
}

#[tokio::test]
async fn invalid_queue_rejects_the_entire_update() {
    let (mut threads, _tx, mut input) = running();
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
        let restored = window.restore();
        assert_eq!(restored.follow_up, "draft");
        assert_eq!(restored.queue, original);
    }
    assert_eq!(window.status().through, 0);
    assert!(input.try_recv().is_err());
    threads.shutdown().await;
}

// Drive the same turn task with a suspended model and explicit activity.
fn running() -> (Threads, mpsc::Sender<Activity>, mpsc::Receiver<Steering>) {
    running_with(|_| pending())
}

fn running_with<F>(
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
    let mut threads = Threads::default();
    let (tx, input) = scripted_turn(&mut threads, request, answer);
    (threads, tx, input)
}

fn scripted_turn<F>(
    threads: &mut Threads,
    request: TurnInput,
    answer: impl FnOnce(mpsc::Sender<Activity>) -> F,
) -> (mpsc::Sender<Activity>, mpsc::Receiver<Steering>)
where
    F: Future<Output = Result<Answer, &'static str>> + Send + 'static,
{
    assert!(!threads.busy());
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
        publish,
    ));
    threads.latest = Some(Turn {
        input: Arc::new(request),
        follow_up: Arc::new(watch::Sender::new(FollowUp::default())),
        started,
        feed,
        control,
        task,
    });
    (tx, input)
}

fn review(tx: &mpsc::Sender<Activity>, step: u32) -> oneshot::Receiver<bool> {
    request(
        tx,
        step,
        Operation::Shell {
            command: "pwd".into(),
            directory: "/".into(),
            timeout_ms: 30_000,
        },
    )
}

fn request(
    tx: &mpsc::Sender<Activity>,
    step: u32,
    operation: Operation,
) -> oneshot::Receiver<bool> {
    let (decision, wait) = oneshot::channel();
    tx.try_send(Activity::Review {
        step,
        operation,
        decision,
    })
    .unwrap();
    wait
}

#[tokio::test(start_paused = true)]
async fn a_missed_terminal_excludes_time_spent_waiting_for_delivery() {
    for stop in [false, true] {
        let (finish, done) = oneshot::channel();
        let (mut threads, _tx, _input) = running_with(|_| async { done.await.unwrap() });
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
                    partial: false,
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
        assert!(Arc::ptr_eq(&terminal, &replay));
        if stop {
            assert!(matches!(&*replay, TurnEvent::Stopped { .. }));
        } else {
            assert!(matches!(&*replay, TurnEvent::Answer(answer) if answer.elapsed_ms == 345_678));
        }
        threads.shutdown().await;
    }
}

#[tokio::test]
async fn reconnect_only_answers_the_review_this_subscription_has_seen() {
    timeout(Duration::from_secs(2), async {
        let (mut threads, tx, _) = running();
        let turn = key("chat", "turn");
        assert!(threads.busy());
        assert!(!threads.forget("chat"));
        assert!(start(&mut threads, key("chat", "next")).is_err());
        assert!(threads.resume(&key("other", "turn"), 0).is_none());
        assert!(threads.resume(&key("chat", "old"), 0).is_none());
        let mut original = threads.resume(&turn, 0).unwrap();
        original.decide(&turn, 1, Decision::CommandsThisTurn).await;
        let decision = review(&tx, 1);
        assert!(matches!(
            &*original.next().await.unwrap(),
            TurnEvent::Review { step: 1, .. }
        ));
        drop(original);

        let mut resumed = threads.resume(&turn, 1).unwrap();
        assert_eq!(resumed.status().approval, Some(1));
        assert!(threads.resume(&turn, 2).is_none());
        threads
            .resume(&turn, 0)
            .unwrap()
            .decide(&turn, 1, Decision::CommandsThisTurn)
            .await;
        for stale in [key("chat", "old"), key("other", "turn")] {
            resumed.stop(&stale).await;
            resumed.decide(&stale, 1, Decision::CommandsThisTurn).await;
        }
        resumed.decide(&turn, 2, Decision::CommandsThisTurn).await;
        resumed.decide(&turn, 1, Decision::Deny).await;
        resumed.decide(&turn, 1, Decision::CommandsThisTurn).await;
        assert!(!decision.await.unwrap());
        assert_eq!(resumed.status().approval, None);

        let next = review(&tx, 2);
        assert!(matches!(
            &*resumed.next().await.unwrap(),
            TurnEvent::Review {
                step: 2,
                automatic: false,
                ..
            }
        ));
        resumed.decide(&turn, 1, Decision::CommandsThisTurn).await;
        resumed.stop(&turn).await;
        assert!(next.await.is_err());
        assert!(matches!(
            &*resumed.next().await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert!(resumed.next().await.is_none());
        assert!(!threads.busy());
        assert!(threads.forget("chat"));
        assert!(threads.resume(&turn, 0).is_none());
    })
    .await
    .unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn queued_stop_prevents_dispatch_in_either_order_with_a_command_grant() {
    timeout(Duration::from_secs(2), async {
        for grant_first in [false, true] {
            let (threads, _, _) = running_with(|tx| async move {
                if review(&tx, 1).await.unwrap() {
                    tx.try_send(Activity::Started { step: 1 }).unwrap();
                }
                pending().await
            });
            let turn = key("chat", "turn");
            let mut window = threads.resume(&turn, 0).unwrap();
            assert!(matches!(
                &*window.next().await.unwrap(),
                TurnEvent::Review { step: 1, .. }
            ));
            assert!(window.cursor.can_decide(1));

            // Queue both controls without yielding the single runtime thread.
            let grant = Control::Decide {
                step: 1,
                decision: Decision::CommandsThisTurn,
            };
            let controls = if grant_first {
                [grant, Control::Stop]
            } else {
                [Control::Stop, grant]
            };
            for control in controls {
                window.control.try_send(control).unwrap();
            }

            assert!(matches!(
                &*window.next().await.unwrap(),
                TurnEvent::Stopped { .. }
            ));
            assert!(window.next().await.is_none());
            let mut replay = threads.resume(&turn, 0).unwrap();
            let status = replay.status();
            assert_eq!((status.through, status.approval), (2, None));
            assert!(matches!(
                &*replay.next().await.unwrap(),
                TurnEvent::Review { step: 1, automatic: false, command, .. } if command == "pwd"
            ));
            assert!(!replay.cursor.can_decide(1));
            assert!(matches!(
                &*replay.next().await.unwrap(),
                TurnEvent::Stopped { .. }
            ));
            assert!(replay.next().await.is_none());
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn command_grant_survives_reconnect_but_never_authorizes_a_file_read() {
    timeout(Duration::from_secs(2), async {
        let (threads, tx, _) = running();
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        let first = review(&tx, 1);
        assert!(matches!(
            &*window.next().await.unwrap(),
            TurnEvent::Review {
                step: 1,
                automatic: false,
                ..
            }
        ));
        window.decide(&turn, 1, Decision::CommandsThisTurn).await;
        assert!(first.await.unwrap());
        drop(window);

        let read = request(
            &tx,
            2,
            Operation::Read {
                project: Some("Runvil".into()),
                path: "/project/private.txt".into(),
                offset: None,
                limit: None,
            },
        );
        let mut window = threads.resume(&turn, 1).unwrap();
        assert!(matches!(
            &*window.next().await.unwrap(),
            TurnEvent::Read { step: 2, .. }
        ));
        assert_eq!(window.status().approval, Some(2));
        window.decide(&turn, 2, Decision::CommandsThisTurn).await;
        window.decide(&turn, 2, Decision::Deny).await;
        assert!(!read.await.unwrap());
        drop(window);

        // There is no window to accept this command. Its metadata must
        // already be available when execution is released.
        let next = request(
            &tx,
            3,
            Operation::Shell {
                command: "cat /notes.txt".into(),
                directory: "/".into(),
                timeout_ms: 30_000,
            },
        );
        assert!(next.await.unwrap());
        let mut replay = threads.resume(&turn, 2).unwrap();
        let status = replay.status();
        assert_eq!((status.through, status.approval), (3, None));
        tx.try_send(Activity::Started { step: 3 }).unwrap();
        assert!(matches!(
            &*replay.next().await.unwrap(),
            TurnEvent::Review { step: 3, automatic: true, command, .. }
                if command == "cat /notes.txt"
        ));
        assert!(!replay.cursor.can_decide(3));
        assert!(matches!(
            &*replay.next().await.unwrap(),
            TurnEvent::ToolStarted { step: 3, .. }
        ));

        replay.stop(&turn).await;
        let canceled = review(&tx, 4);
        assert!(canceled.await.is_err());
        assert!(matches!(
            &*replay.next().await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn read_grant_covers_only_the_reviewed_project_file_for_one_turn() {
    const FILE: &str = "/project/note.txt";
    let read = |project: Option<&str>, path: &str, offset: Option<i32>| Operation::Read {
        project: project.map(str::to_owned),
        path: path.into(),
        offset,
        limit: offset.map(|_| 1),
    };
    timeout(Duration::from_secs(2), async {
        let (threads, tx, _) = running();
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        let project = Some("Runvil");
        for (step, decision) in [(1, Decision::Once), (2, Decision::ReadFileThisTurn)] {
            let wait = request(&tx, step, read(project, FILE, Some(1)));
            assert!(matches!(
                &*window.next().await.unwrap(),
                TurnEvent::Read {
                    automatic: false,
                    ..
                }
            ));
            assert_eq!(window.status().approval, Some(step));
            // A late grant from another chat can share this turn ID and step.
            let stale = key("other", &turn.id);
            window
                .decide(&stale, step, Decision::ReadFileThisTurn)
                .await;
            window.decide(&turn, step, decision).await;
            assert!(wait.await.unwrap());
        }
        drop(window);

        for (step, offset) in [(3, Some(2)), (4, None)] {
            assert!(
                request(&tx, step, read(project, FILE, offset))
                    .await
                    .unwrap()
            );
        }
        let mut window = threads.resume(&turn, 2).unwrap();
        assert_eq!(window.status().approval, None);
        for expected in [Some(2), None] {
            assert!(matches!(
                &*window.next().await.unwrap(),
                TurnEvent::Read { automatic: true, offset, .. } if *offset == expected
            ));
        }

        for (step, operation) in (5..).zip([
            read(project, "/project/note.txt.bak", None),
            read(project, "/project/NOTE.txt", None),
            read(Some("Other"), FILE, None),
            read(None, FILE, None),
            Operation::SearchProjectFile {
                project: "Runvil".into(),
                path: FILE.into(),
                query: "notes".into(),
            },
        ]) {
            let project_file = matches!(
                operation,
                Operation::Read {
                    project: Some(_),
                    ..
                }
            );
            let wait = request(&tx, step, operation);
            window.next().await.unwrap();
            assert_eq!(window.status().approval, Some(step));
            let wrong_step_or_tool = if project_file { 2 } else { step };
            window
                .decide(&turn, wrong_step_or_tool, Decision::ReadFileThisTurn)
                .await;
            window.decide(&turn, step, Decision::Deny).await;
            assert!(!wait.await.unwrap());
        }
        window.stop(&turn).await;
        assert!(matches!(
            &*window.next().await.unwrap(),
            TurnEvent::Stopped { .. }
        ));

        let (fresh, tx, _) = running();
        let mut window = fresh.resume(&turn, 0).unwrap();
        let wait = request(&tx, 1, read(project, FILE, None));
        window.next().await.unwrap();
        assert_eq!(window.status().approval, Some(1));
        window.decide(&turn, 1, Decision::Deny).await;
        assert!(!wait.await.unwrap());
    })
    .await
    .unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn expired_read_grant_and_replay_cannot_authorize_another_project() {
    // Turn IDs are unique within a chat. Even the visible project labels
    // and paths can be identical while the selected project IDs differ.
    let input = |thread: &str, project: &str| TurnInput {
        thread: thread.into(),
        project: Some(project.into()),
        id: "same".into(),
        ..TurnInput::default()
    };
    let read = |tx: &mpsc::Sender<Activity>, step| {
        request(
            tx,
            step,
            Operation::Read {
                project: Some("Runvil".into()),
                path: "/project/note.txt".into(),
                offset: None,
                limit: None,
            },
        )
    };
    timeout(Duration::from_secs(2), async {
        let mut threads = Threads::default();
        let (expire, expired) = oneshot::channel();
        let (tx, _) = scripted_turn(&mut threads, input("a", "first"), |_| async move {
            expired.await.unwrap();
            Err("Tool approval timed out.")
        });
        let a = key("a", "same");
        let b = key("b", "same");
        let mut old = threads.resume(&a, 0).unwrap();
        let first = read(&tx, 1);
        old.next().await.unwrap();
        old.decide(&a, 1, Decision::ReadFileThisTurn).await;
        assert!(first.await.unwrap());
        assert!(read(&tx, 2).await.unwrap());
        let waiting = review(&tx, 3);
        let mut replay = threads.resume(&a, 1).unwrap();
        assert!(matches!(
            &*replay.next().await.unwrap(),
            TurnEvent::Read {
                automatic: true,
                ..
            }
        ));
        replay.next().await.unwrap();
        assert_eq!(replay.status().approval, Some(3));
        expire.send(()).unwrap();
        assert!(waiting.await.is_err());
        assert!(matches!(
            &*replay.next().await.unwrap(),
            TurnEvent::Failed { .. }
        ));
        assert_eq!(replay.status().approval, None);

        let (tx, _) = scripted_turn(&mut threads, input("b", "second"), |_| pending());
        assert!(threads.resume(&a, 0).is_none());
        let mut current = threads.resume(&b, 0).unwrap();
        let second = read(&tx, 1);
        assert!(matches!(
            &*current.next().await.unwrap(),
            TurnEvent::Read {
                automatic: false,
                ..
            }
        ));
        old.decide(&a, 1, Decision::ReadFileThisTurn).await;
        replay.stop(&a).await;
        current.decide(&a, 1, Decision::ReadFileThisTurn).await;
        current.stop(&a).await;
        current.decide(&b, 1, Decision::Deny).await;
        assert!(!second.await.unwrap());

        let canceled = read(&tx, 2);
        current.next().await.unwrap();
        assert_eq!(current.status().approval, Some(2));
        current.stop(&b).await;
        assert!(canceled.await.is_err());
        let mut replay = threads.resume(&b, 1).unwrap();
        assert_eq!(replay.status().approval, None);
        assert!(matches!(
            &*replay.next().await.unwrap(),
            TurnEvent::Read {
                automatic: false,
                ..
            }
        ));
        assert!(matches!(
            &*replay.next().await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert!(replay.next().await.is_none());
    })
    .await
    .unwrap();
}

#[tokio::test(flavor = "current_thread")]
async fn abandoned_read_cannot_grant_access_and_stop_beats_a_queued_automatic_read() {
    timeout(Duration::from_secs(2), async {
        let (threads, tx, _) = running();
        let turn = key("chat", "turn");
        let read = |step| {
            request(
                &tx,
                step,
                Operation::Read {
                    project: Some("Runvil".into()),
                    path: "/project/note.txt".into(),
                    offset: None,
                    limit: Some(1),
                },
            )
        };

        let mut window = threads.resume(&turn, 0).unwrap();
        let abandoned = read(1);
        window.next().await.unwrap();
        // The tool waiter has canceled. Sending a decision to the actor
        // is not enough to authorize later reads when delivery fails.
        drop(abandoned);
        window.decide(&turn, 1, Decision::ReadFileThisTurn).await;
        drop(window);

        let mut resumed = threads.resume(&turn, 1).unwrap();
        let second = read(2);
        assert!(matches!(
            &*resumed.next().await.unwrap(),
            TurnEvent::Read {
                step: 2,
                automatic: false,
                ..
            }
        ));
        assert_eq!(resumed.status().approval, Some(2));
        resumed.decide(&turn, 2, Decision::ReadFileThisTurn).await;
        assert!(second.await.unwrap());

        // Both messages reach the actor before this runtime thread yields.
        // The prior grant must not allow step 3 to outrun Stop.
        let queued = read(3);
        resumed.control.try_send(Control::Stop).unwrap();
        assert!(queued.await.is_err());
        assert!(matches!(
            &*resumed.next().await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert_eq!(resumed.status().through, 3);
        assert_eq!(resumed.status().approval, None);
        assert!(resumed.next().await.is_none());
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn reconnect_replays_a_running_tool_without_reopening_its_review() {
    timeout(Duration::from_secs(2), async {
        let (threads, tx, _) = running();
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        let decision = review(&tx, 1);
        assert!(matches!(
            &*window.next().await.unwrap(),
            TurnEvent::Review { step: 1, .. }
        ));
        window.decide(&turn, 1, Decision::Once).await;
        assert!(decision.await.unwrap());
        tx.try_send(Activity::Started { step: 1 }).unwrap();

        // The server read the start, but the socket closed before delivery.
        window.next().await.unwrap();
        drop(window);
        let mut resumed = threads.resume(&turn, 1).unwrap();
        assert_eq!(resumed.status().approval, None);
        assert_eq!(resumed.status().through, 2);
        assert!(matches!(
            &*resumed.next().await.unwrap(),
            TurnEvent::ToolStarted { id, step: 1 } if id == "turn"
        ));
        assert!(!resumed.cursor.can_decide(1));
        resumed.decide(&turn, 1, Decision::Once).await;
        resumed.stop(&turn).await;
        assert!(matches!(
            &*resumed.next().await.unwrap(),
            TurnEvent::Stopped { .. }
        ));
        assert!(resumed.next().await.is_none());
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn reload_rebuilds_the_original_input_and_only_the_second_review_is_live() {
    timeout(Duration::from_secs(2), async {
        let (mut threads, tx, mut steering) = running();
        let turn = key("chat", "turn");
        let mut window = threads.resume(&turn, 0).unwrap();
        let first = review(&tx, 1);
        window.next().await.unwrap();
        window.decide(&turn, 1, Decision::Once).await;
        assert!(first.await.unwrap());
        tx.try_send(Activity::Started { step: 1 }).unwrap();
        tx.try_send(Activity::Output {
            step: 1,
            approved: true,
            failed: false,
            exit: Some(0),
            duration_ms: Some(12),
            text: "/".into(),
        })
        .unwrap();
        window.next().await.unwrap();
        window.next().await.unwrap();
        let second = review(&tx, 2);
        window.next().await.unwrap();
        let draft = "  Unsent follow-up\nnext line  ";
        let window_writer = window.follow_up_writer();
        window_writer.remember(&turn, draft.into(), None);
        drop(window);

        let mut restored = threads.resume(&turn, 0).unwrap();
        let status = restored.status();
        assert_eq!((status.through, status.approval), (4, Some(2)));
        let snapshot = restored.restore();
        assert_eq!(snapshot.input.prompt, "Inspect my copy");
        assert_eq!(snapshot.follow_up, draft);
        assert!(matches!(snapshot.input.files.as_slice(), [
            Attachment::ToolFile { name, text }
        ] if name == "notes.txt" && text == "original copy"));

        for _ in 0..status.through {
            assert!(!restored.cursor.can_decide(1));
            assert!(!restored.cursor.can_decide(2));
            restored.next().await.unwrap();
        }
        restored.decide(&turn, 1, Decision::Once).await;
        restored.decide(&turn, 2, Decision::Deny).await;
        assert!(!second.await.unwrap());
        assert!(steering.try_recv().is_err());
        let status = restored.status();
        assert_eq!((status.through, status.approval), (4, None));
        threads.shutdown().await;
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn shutdown_releases_the_pending_review_and_waits_for_task_cleanup() {
    let (mut threads, tx, _) = running();
    let turn = key("chat", "turn");
    let mut window = threads.resume(&turn, 0).unwrap();
    let mut decision = review(&tx, 1);
    window.next().await.unwrap();
    timeout(Duration::from_secs(2), threads.shutdown())
        .await
        .unwrap();
    assert!(tx.is_closed());
    assert_eq!(
        decision.try_recv(),
        Err(oneshot::error::TryRecvError::Closed)
    );
    assert!(threads.resume(&turn, 0).is_none());
    assert_eq!(window.status().approval, None);
    assert!(matches!(
        &*window.next().await.unwrap(),
        TurnEvent::Stopped { .. }
    ));
    assert!(window.next().await.is_none());
}

#[tokio::test]
async fn losing_the_task_cannot_strand_a_window_on_an_unanswerable_review() {
    let (threads, tx, _) = running();
    let turn = key("chat", "turn");
    let mut window = threads.resume(&turn, 0).unwrap();
    let decision = review(&tx, 1);
    window.next().await.unwrap();
    threads.latest.as_ref().unwrap().task.abort();
    timeout(Duration::from_secs(2), tx.closed()).await.unwrap();
    assert!(decision.await.is_err());
    assert!(window.next().await.is_none());
    assert!(!threads.busy());
    assert!(threads.resume(&turn, 1).is_none());
}

#[tokio::test]
async fn steering_preserves_the_review_and_only_consumed_input_replays() {
    let (mut threads, tx, mut input) = running();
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
    assert_eq!(original.restore().steering, None);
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
    assert_eq!(resumed.status().approval, Some(1));
    assert_eq!(resumed.status().steering.as_deref(), Some("msg"));
    assert_eq!(resumed.restore().steering.as_deref(), Some("msg"));
    queue.reverse();
    let resumed_writer = resumed.follow_up_writer();
    resumed_writer.remember(&turn, "edited draft".into(), Some(queue.clone()));
    assert!(
        resumed
            .steer(&turn, "msg".into(), "different".into())
            .await
            .is_err()
    );
    resumed.decide(&turn, 1, Decision::Deny).await;
    assert!(!decision.await.unwrap());
    drop(resumed);

    let Steering { request, text } = input.try_recv().unwrap();
    assert!(input.try_recv().is_err());
    tx.try_send(Activity::Steered { request, text }).unwrap();
    let mut replay = threads.resume(&turn, 1).unwrap();
    assert!(matches!(
        &*replay.next().await.unwrap(),
        TurnEvent::Steered { id, request, text }
            if id == "turn" && request == "msg" && text == "  Be brief.\n"
    ));
    // If the window missed Steered, a reload can still identify the exact
    // consumed row until the window confirms its removal.
    let restored = threads.resume(&turn, 0).unwrap().restore();
    assert_eq!(restored.queue, queue);
    assert_eq!(restored.steering.as_deref(), Some("msg"));
    queue.remove(0);
    let replay_writer = replay.follow_up_writer();
    replay_writer.remember(&turn, restored.follow_up, Some(queue));
    assert_eq!(replay.restore().steering, None);
    let mut caught_up = threads.resume(&turn, 2).unwrap();
    threads.shutdown().await;
    assert!(matches!(
        &*caught_up.next().await.unwrap(),
        TurnEvent::Stopped { .. }
    ));
}

#[tokio::test(flavor = "current_thread")]
async fn late_steering_admission_survives_a_lost_queue_snapshot() {
    use std::task::{Context, Waker};

    let (mut threads, tx, mut input) = running();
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
    assert_eq!((status.through, status.approval), (1, Some(1)));
    assert_eq!((status.steering, saved.steering), (None, None));
    let accepted = timeout(Duration::from_secs(2), input.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(accepted.request, "b");
    let (status, saved) = resumed.restore_with_status();
    assert_eq!(status.steering.as_deref(), Some("b"));
    assert_eq!((status.through, status.approval), (1, Some(1)));
    assert_eq!(saved.steering, None);

    let resumed_writer = resumed.follow_up_writer();
    resumed_writer.remember(&turn, "draft".into(), Some(vec![first, second]));
    let mut reload = threads.resume(&turn, 0).unwrap();
    let (status, saved) = reload.restore_with_status();
    assert_eq!((status.through, status.approval), (1, Some(1)));
    assert_eq!(status.steering.as_deref(), Some("b"));
    assert_eq!(saved.steering, status.steering);
    assert!(input.try_recv().is_err());
    reload.next().await.unwrap();
    reload.decide(&turn, 1, Decision::Deny).await;
    assert!(!decision.await.unwrap());
    tx.try_send(Activity::Steered {
        request: accepted.request,
        text: accepted.text,
    })
    .unwrap();
    assert!(
        matches!(&*reload.next().await.unwrap(), TurnEvent::Steered { request, .. } if request == "b")
    );
    threads.shutdown().await;
}

#[tokio::test]
async fn a_steering_marker_requires_the_exact_accepted_row() {
    let (mut threads, _tx, input) = running();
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
    assert_eq!(window.restore().steering, None);
    assert_eq!(window.status().steering.as_deref(), Some("other"));
    window
        .steer(&turn, "b".into(), "same".into())
        .await
        .unwrap();
    window_writer.remember(&turn, "draft".into(), None);
    assert_eq!(window.restore().steering.as_deref(), Some("b"));
    queue[1].text = "edited".into();
    window_writer.remember(&turn, "draft".into(), Some(queue));
    assert_eq!(window.restore().steering, None);
    assert_eq!(window.status().steering.as_deref(), Some("b"));
    drop(input);
    threads.shutdown().await;
}

#[tokio::test]
async fn steering_budget_counts_unique_accepted_messages_across_subscriptions() {
    let (mut threads, _tx, mut input) = running();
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
        assert_eq!(input.try_recv().unwrap().request, request);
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
    let (threads, _tx, _input) = running();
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
    let saved = replay.restore();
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
    let (mut threads, tx, mut input) = running();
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
    let snapshot = resumed.restore();
    assert_eq!(snapshot.follow_up, "original");
    assert_eq!(snapshot.queue, std::slice::from_ref(&row));
    resumed.next().await.unwrap();
    resumed_writer.remember(&turn, "edited after reload".into(), Some(vec![]));
    // The old socket's pending write arrives after the new window's edit.
    original_writer.remember(&turn, "stale".into(), Some(vec![row]));
    drop(original);
    drop(resumed);

    let second_reload = threads.resume(&turn, 0).unwrap();
    let state = second_reload.restore();
    assert_eq!(second_reload.status().approval, Some(1));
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
    let (mut threads, _tx, mut input) = running();
    let turn = key("chat", "turn");
    let window = threads.resume(&turn, 0).unwrap();
    let writer = window.follow_up_writer();
    let observer = threads.resume(&turn, 0).unwrap();
    let (status, saved) = observer.restore_with_status();
    assert_eq!(status.through, 0);
    assert_eq!(saved.follow_up, "");
    writer.remember(&turn, "first".into(), None);
    assert_eq!(observer.restore().follow_up, "first");

    // A second claim on the original subscription still replaces the writer.
    let replacement = window.follow_up_writer();
    replacement.remember(&turn, "second".into(), None);
    drop(replacement);
    writer.remember(&turn, "late".into(), None);
    assert_eq!(observer.restore().follow_up, "second");
    assert!(input.try_recv().is_err());
    threads.shutdown().await;
}

#[tokio::test]
async fn a_socket_writer_does_not_keep_a_deleted_turn_or_follow_a_reused_key() {
    let mut threads = Threads::default();
    let turn = key("chat", "one");
    let mut first = start(&mut threads, turn.clone()).unwrap();
    let saved = Arc::downgrade(&first.follow_up);
    let old = first.follow_up_writer();
    assert!(first.next().await.unwrap().is_terminal());
    drop(first);
    old.remember(&turn, "last edit".into(), None);
    assert_eq!(
        threads.resume(&turn, 0).unwrap().restore().follow_up,
        "last edit"
    );
    assert!(threads.forget("chat"));
    assert!(saved.upgrade().is_none());
    let next = start(&mut threads, turn.clone()).unwrap();
    old.remember(&turn, "stale edit".into(), None);
    assert_eq!(next.restore().follow_up, "");
    threads.shutdown().await;
}
