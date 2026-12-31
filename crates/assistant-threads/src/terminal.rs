//! Cached committed terminal facts. Receipt policy belongs to the server.

use std::collections::BTreeMap;
use tokio::sync::watch;

/// Committed frontier of one chat; unavailable is never an empty history.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TerminalHead {
    /// Known latest terminal, or none before the first terminal.
    Known(Option<String>),
    /// Storage or deletion interrupted observation.
    Unavailable(String),
}

/// Replacement heads keyed by exact conversation identity.
pub type TerminalHeads = BTreeMap<String, TerminalHead>;

#[derive(Clone)]
pub(super) struct Heads(pub(super) watch::Sender<TerminalHeads>);

impl Default for Heads {
    fn default() -> Self {
        Self(watch::channel(BTreeMap::new()).0)
    }
}

impl Heads {
    pub(super) fn set(&self, thread: &str, head: TerminalHead) {
        self.0.send_modify(|heads| {
            heads.insert(thread.to_owned(), head);
        });
    }

    pub(super) fn remove(&self, thread: &str) {
        self.0.send_modify(|heads| {
            heads.remove(thread);
        });
    }

    pub(super) fn publisher(&self, thread: &str) -> Publisher {
        Publisher {
            heads: self.clone(),
            thread: thread.to_owned(),
        }
    }
}

#[derive(Clone)]
pub(super) struct Publisher {
    heads: Heads,
    thread: String,
}

impl Publisher {
    pub(super) fn committed(&self, id: &str) {
        self.heads
            .set(&self.thread, TerminalHead::Known(Some(id.to_owned())));
    }

    pub(super) fn unavailable(&self) {
        self.heads.set(
            &self.thread,
            TerminalHead::Unavailable(uuid::Uuid::new_v4().to_string()),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Thread, Threads};
    use assistant_journal::Journal;
    use assistant_protocol::{PendingMessages, TurnInput};
    use std::future::Future;
    use std::sync::Arc;
    use std::task::{Context, Poll, Waker};

    #[tokio::test]
    async fn terminal_head_precedes_delivery_and_reference_rollback_restores_it() {
        let mut threads = Threads::memory();
        let mut turn = threads
            .start(
                TurnInput {
                    thread: "chat".into(),
                    id: "one".into(),
                    ..TurnInput::default()
                },
                assistant_inference::Catalog::default().settings(String::new(), None),
                assistant_input::Question::new(String::new()),
                PendingMessages::default(),
            )
            .await
            .unwrap();
        assert_eq!(
            threads.heads.0.borrow().get("chat"),
            Some(&TerminalHead::Known(None))
        );
        assert!(!threads.forget("chat").await);
        assert_eq!(
            threads.heads.0.borrow().get("chat"),
            Some(&TerminalHead::Known(None))
        );
        assert!(turn.next().await.unwrap().is_terminal());
        let expected = TerminalHead::Known(Some("one".into()));
        assert_eq!(threads.heads.0.borrow().get("chat"), Some(&expected));
        let retained = Arc::clone(&threads.entries["chat"].journal);
        assert!(!threads.forget("chat").await);
        assert!(threads.contains("chat"));
        assert_eq!(threads.heads.0.borrow().get("chat"), Some(&expected));
        drop(retained);
        assert!(threads.forget("chat").await);
        assert!(threads.heads.0.borrow().is_empty());
    }

    #[tokio::test]
    async fn failed_close_keeps_unknown_head_and_delete_retry_available() {
        let mut threads = Threads::memory();
        let journal = Arc::new(Journal::memory());
        let recording = journal
            .admit(&TurnInput {
                thread: "chat".into(),
                id: "one".into(),
                ..TurnInput::default()
            })
            .await
            .unwrap();
        threads.entries.insert(
            "chat".into(),
            Thread {
                conversation: Arc::default(),
                journal,
                latest: None,
            },
        );
        threads.heads.set("chat", TerminalHead::Known(None));
        assert!(!threads.forget("chat").await);
        assert!(!threads.contains("chat"));
        assert!(matches!(
            threads.heads.0.borrow().get("chat"),
            Some(TerminalHead::Unavailable(_))
        ));
        drop(recording);
        assert!(threads.forget("chat").await);
        assert!(threads.heads.0.borrow().is_empty());
    }

    #[tokio::test]
    async fn reconciliation_does_not_overwrite_a_new_uncertainty_generation() {
        let mut threads = Threads::memory();
        let journal = Arc::new(Journal::memory());
        let mut recording = journal
            .admit(&TurnInput {
                thread: "chat".into(),
                id: "one".into(),
                ..TurnInput::default()
            })
            .await
            .unwrap();
        recording
            .event(&assistant_protocol::TurnEvent::Stopped { id: "one".into() })
            .await
            .unwrap();
        drop(recording);
        threads.entries.insert(
            "chat".into(),
            Thread {
                conversation: Arc::default(),
                journal,
                latest: None,
            },
        );
        threads
            .heads
            .set("chat", TerminalHead::Unavailable("old".into()));
        // Poll into Journal::turns (which dispatches to the blocking pool), then
        // invalidate again before the future can publish its captured result.
        let mut reconcile = Box::pin(threads.reconcile_terminal_heads());
        assert!(matches!(
            reconcile
                .as_mut()
                .poll(&mut Context::from_waker(Waker::noop())),
            Poll::Pending
        ));
        threads
            .heads
            .set("chat", TerminalHead::Unavailable("new".into()));
        reconcile.await;
        assert_eq!(
            threads.heads.0.borrow().get("chat"),
            Some(&TerminalHead::Unavailable("new".into()))
        );
        threads.reconcile_terminal_heads().await;
        assert_eq!(
            threads.heads.0.borrow().get("chat"),
            Some(&TerminalHead::Known(Some("one".into())))
        );
        threads.shutdown().await;
    }

    #[tokio::test]
    async fn removal_failure_keeps_unknown_head_until_safe_retry_succeeds() {
        let directory = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let target = directory.path().join(&thread);
        std::fs::write(&target, "fixture preventing directory removal").unwrap();
        let mut threads = Threads::memory();
        threads.root = Some(directory.path().into());
        threads.heads.set(&thread, TerminalHead::Known(None));
        assert!(!threads.forget(&thread).await);
        assert!(matches!(
            threads.heads.0.borrow().get(&thread),
            Some(TerminalHead::Unavailable(_))
        ));
        std::fs::remove_file(&target).unwrap();
        std::fs::create_dir(&target).unwrap();
        assert!(threads.forget(&thread).await);
        assert!(threads.heads.0.borrow().is_empty());
    }
}
