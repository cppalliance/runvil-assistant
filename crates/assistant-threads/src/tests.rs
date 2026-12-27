use std::future::pending;
use std::time::Duration;

use assistant_chat::{Catalog, Operation};
use tokio::sync::oneshot;
use tokio::time::timeout;

use super::*;

fn key(thread: &str, id: &str) -> TurnKey {
    TurnKey {
        thread: thread.into(),
        id: id.into(),
    }
}

// Invalid input completes locally without opening a provider.
fn start(threads: &mut Threads, key: TurnKey) -> Result<Subscription, &'static str> {
    threads.start(
        key,
        Catalog::default().settings(String::new(), None),
        Question::new(String::new()),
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
        assert!(threads.resume(turn, 0).is_some());
        assert!(threads.resume(turn, 1).is_none());
        assert!(start(&mut threads, first.clone()).is_err());
    }
    assert!(threads.resume(&first, 0).is_none());
    assert!(threads.resume(&second, 0).is_none());
    assert!(threads.forget("chat"));
    assert!(threads.forget("chat"));
    assert!(threads.resume(&other, 0).is_some());
    assert!(start(&mut threads, first).is_ok());
    threads.shutdown().await;
}

// Drive the same turn task with a suspended model and explicit activity.
fn running() -> (Threads, mpsc::Sender<Activity>) {
    let (tx, rx) = mpsc::channel(2);
    let (control, commands) = mpsc::channel(8);
    let (publish, feed) = watch::channel(Timeline::default());
    let key = key("chat", "turn");
    let task = tokio::spawn(run_turn(key.id.clone(), pending(), rx, commands, publish));
    let mut threads = Threads::default();
    threads.latest = Some(Run {
        key,
        feed,
        control,
        task,
    });
    (threads, tx)
}

fn review(tx: &mpsc::Sender<Activity>, step: u32) -> oneshot::Receiver<bool> {
    let (decision, wait) = oneshot::channel();
    tx.try_send(Activity::Review {
        step,
        operation: Operation::Shell {
            command: "pwd".into(),
            directory: "/".into(),
            timeout_ms: 30_000,
        },
        decision,
    })
    .unwrap();
    wait
}

#[tokio::test]
async fn reconnect_only_answers_the_review_this_subscription_has_seen() {
    timeout(Duration::from_secs(2), async {
        let (mut threads, tx) = running();
        let turn = key("chat", "turn");
        assert!(threads.busy());
        assert!(!threads.forget("chat"));
        assert!(start(&mut threads, key("chat", "next")).is_err());
        assert!(threads.resume(&key("other", "turn"), 0).is_none());
        assert!(threads.resume(&key("chat", "old"), 0).is_none());
        let mut original = threads.resume(&turn, 0).unwrap();
        original.decide("turn", 1, true).await;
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
            .decide("turn", 1, true)
            .await;
        resumed.stop("old").await;
        resumed.decide("old", 1, true).await;
        resumed.decide("turn", 2, true).await;
        resumed.decide("turn", 1, false).await;
        resumed.decide("turn", 1, true).await;
        assert!(!decision.await.unwrap());
        assert_eq!(resumed.status().approval, None);

        let next = review(&tx, 2);
        assert!(matches!(
            &*resumed.next().await.unwrap(),
            TurnEvent::Review { step: 2, .. }
        ));
        resumed.decide("turn", 1, true).await;
        resumed.stop("turn").await;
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

#[tokio::test]
async fn shutdown_releases_the_pending_review_and_waits_for_task_cleanup() {
    let (mut threads, tx) = running();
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
    let (threads, tx) = running();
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
