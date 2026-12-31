//! Receipt policy inside the existing profile owner.

use assistant_protocol::{
    ReadAttention, ReadOperation, ReadRevision, ReadSnapshot, ReadState, ReadStatus,
    ReadUnavailable,
};
use assistant_threads::{TerminalHead, TerminalHeads};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Receipt {
    acknowledged: Option<String>,
    manual: bool,
    edit: String,
}

pub(super) type Receipts = BTreeMap<String, Receipt>;

pub(super) fn valid(receipts: &Receipts) -> bool {
    receipts.iter().all(|(thread, receipt)| {
        uuid::Uuid::parse_str(thread).is_ok()
            && uuid::Uuid::parse_str(&receipt.edit).is_ok()
            && receipt
                .acknowledged
                .as_ref()
                .is_none_or(|id| !id.is_empty() && id.len() <= 64)
    })
}

pub(super) fn state(
    heads: &TerminalHeads,
    receipts: &Receipts,
    thread: &str,
) -> Result<ReadState, ReadUnavailable> {
    let terminal = match heads.get(thread) {
        None => return Err(ReadUnavailable::Missing),
        Some(TerminalHead::Unavailable(_)) => return Err(ReadUnavailable::History),
        Some(TerminalHead::Known(terminal)) => terminal.clone(),
    };
    let receipt = receipts.get(thread);
    let acknowledged = receipt.and_then(|receipt| receipt.acknowledged.as_ref());
    Ok(ReadState {
        thread: thread.to_owned(),
        revision: ReadRevision {
            terminal: terminal.clone(),
            edit: receipt.map_or_else(
                || format!("initial:{thread}"),
                |receipt| receipt.edit.clone(),
            ),
        },
        attention: if receipt.is_some_and(|receipt| receipt.manual) {
            ReadAttention::Reminder
        } else if terminal.as_ref() != acknowledged {
            ReadAttention::Result
        } else {
            ReadAttention::Read
        },
    })
}

pub(super) fn snapshot(
    heads: &TerminalHeads,
    receipts: &Receipts,
    available: bool,
) -> ReadSnapshot {
    ReadSnapshot {
        states: heads
            .keys()
            .map(|thread| {
                if available && let Ok(state) = state(heads, receipts, thread) {
                    ReadStatus::Available { state }
                } else {
                    ReadStatus::Unavailable {
                        thread: thread.clone(),
                    }
                }
            })
            .collect(),
    }
}

pub(super) fn edited(before: &ReadState, operation: ReadOperation, receipts: &Receipts) -> Receipt {
    Receipt {
        acknowledged: match operation {
            ReadOperation::Read => before.revision.terminal.clone(),
            ReadOperation::Unread => receipts
                .get(&before.thread)
                .and_then(|receipt| receipt.acknowledged.clone()),
        },
        manual: matches!(operation, ReadOperation::Unread),
        edit: uuid::Uuid::new_v4().to_string(),
    }
}

pub(super) fn saved_state(mut before: ReadState, receipt: &Receipt) -> ReadState {
    before.revision.edit.clone_from(&receipt.edit);
    before.attention = if receipt.manual {
        ReadAttention::Reminder
    } else if before.revision.terminal != receipt.acknowledged {
        ReadAttention::Result
    } else {
        ReadAttention::Read
    };
    before
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adoption_and_every_manual_edit_preserve_new_results() {
        let mut heads = TerminalHeads::from([("chat".into(), TerminalHead::Known(None))]);
        let mut receipts = Receipts::new();
        let empty = state(&heads, &receipts, "chat").unwrap();
        assert_eq!(empty.attention, ReadAttention::Read);
        heads.insert("chat".into(), TerminalHead::Known(Some("one".into())));
        let first = state(&heads, &receipts, "chat").unwrap();
        assert_eq!(first.attention, ReadAttention::Result);
        for operation in [
            ReadOperation::Unread,
            ReadOperation::Unread,
            ReadOperation::Read,
        ] {
            let before = state(&heads, &receipts, "chat").unwrap();
            receipts.insert("chat".into(), edited(&before, operation, &receipts));
            assert_ne!(
                before.revision.edit,
                state(&heads, &receipts, "chat").unwrap().revision.edit
            );
        }
        assert_eq!(
            state(&heads, &receipts, "chat").unwrap().attention,
            ReadAttention::Read
        );
        heads.insert("chat".into(), TerminalHead::Known(Some("two".into())));
        assert_eq!(
            state(&heads, &receipts, "chat").unwrap().attention,
            ReadAttention::Result
        );
        heads.insert("chat".into(), TerminalHead::Unavailable("unknown".into()));
        assert_eq!(
            state(&heads, &receipts, "chat"),
            Err(ReadUnavailable::History)
        );
    }

    fn projected(updates: &super::super::Updates) -> ReadState {
        match updates.read_snapshot().states.into_iter().next().unwrap() {
            ReadStatus::Available { state } => state,
            ReadStatus::Unavailable { .. } => panic!("expected available fixture"),
        }
    }

    #[tokio::test]
    async fn saves_are_acknowledged_stale_marks_reject_and_failed_candidates_never_leak() {
        use super::super::{Profile, Store};
        use assistant_protocol::{Drafts, ReadStateResult};
        use std::{fs, sync::Arc};
        let dir = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let (heads, feed) = tokio::sync::watch::channel(TerminalHeads::from([(
            thread.clone(),
            TerminalHead::Known(Some("one".into())),
        )]));
        let (updates, writer) = Profile::open(dir.path().into())
            .await
            .unwrap()
            .start_with_heads(Arc::new(|| None), feed);
        let initial = projected(&updates);
        let ReadStateResult::Saved { state: marked } = updates
            .set_read_state(
                thread.clone(),
                initial.revision.clone(),
                ReadOperation::Unread,
            )
            .await
        else {
            panic!("not saved")
        };
        assert_eq!(marked.attention, ReadAttention::Reminder);
        assert_eq!(
            updates
                .set_read_state(thread.clone(), initial.revision, ReadOperation::Read)
                .await,
            ReadStateResult::Changed {
                state: marked.clone()
            }
        );
        // Returning Saved proves bytes are already on disk, while the lease remains held.
        let saved: super::super::State =
            serde_json::from_slice(&fs::read(dir.path().join("drafts.json")).unwrap()).unwrap();
        assert_eq!(saved.read_receipts[&thread].edit, marked.revision.edit);
        assert_eq!(
            Store::open(dir.path().into()).err().unwrap().kind(),
            std::io::ErrorKind::WouldBlock
        );
        heads.send_modify(|map| {
            map.insert(thread.clone(), TerminalHead::Known(Some("two".into())));
        });
        assert!(matches!(
            updates
                .set_read_state(thread.clone(), marked.revision, ReadOperation::Read)
                .await,
            ReadStateResult::Changed { .. }
        ));
        let current = projected(&updates);
        let path = dir.path().join("drafts.json");
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert_eq!(
            updates
                .set_read_state(
                    thread.clone(),
                    current.revision.clone(),
                    ReadOperation::Read
                )
                .await,
            ReadStateResult::Unavailable {
                reason: ReadUnavailable::Storage
            }
        );
        assert_eq!(projected(&updates), current);
        assert_eq!(
            Store::open(dir.path().into()).err().unwrap().kind(),
            std::io::ErrorKind::WouldBlock
        );
        fs::remove_dir(&path).unwrap();
        updates.remember(Drafts::default());
        drop(updates);
        writer.await.unwrap().unwrap();
        let (_, reopened) = Store::open(dir.path().into()).unwrap();
        assert_eq!(reopened.read_receipts[&thread].edit, current.revision.edit);
        assert!(reopened.read_receipts[&thread].manual);
    }

    #[tokio::test]
    async fn lost_waiter_does_not_cancel_save_and_delete_retires_the_receipt() {
        use super::super::{Profile, Store, writer::Command};
        use std::sync::Arc;
        let dir = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let (heads, feed) = tokio::sync::watch::channel(TerminalHeads::from([(
            thread.clone(),
            TerminalHead::Known(None),
        )]));
        let (mut updates, writer) = Profile::open(dir.path().into())
            .await
            .unwrap()
            .start_with_heads(Arc::new(|| None), feed);
        let initial = projected(&updates);
        let (reply, receive) = tokio::sync::oneshot::channel();
        updates
            .commands
            .try_send(Command::Set {
                thread: thread.clone(),
                expected: initial.revision,
                operation: ReadOperation::Unread,
                reply,
            })
            .unwrap();
        drop(receive);
        updates.reads.changed().await.unwrap();
        assert_eq!(projected(&updates).attention, ReadAttention::Reminder);
        heads.send_modify(|map| {
            map.remove(&thread);
        });
        updates.deleted(&thread).await;
        assert_eq!(updates.read_snapshot().states, [] as [ReadStatus; 0]);
        drop(updates);
        writer.await.unwrap().unwrap();
        assert!(
            Store::open(dir.path().into())
                .unwrap()
                .1
                .read_receipts
                .is_empty()
        );
    }

    #[tokio::test]
    async fn receipt_budget_failure_keeps_old_state_and_later_drafts_save() {
        use super::super::{Profile, Store};
        use assistant_protocol::{Drafts, ReadStateResult};
        use std::sync::Arc;
        let dir = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let (_heads, feed) = tokio::sync::watch::channel(TerminalHeads::from([(
            thread.clone(),
            TerminalHead::Known(None),
        )]));
        let (updates, writer) = Profile::open(dir.path().into())
            .await
            .unwrap()
            .start_with_heads(Arc::new(|| None), feed);
        updates.snapshots.send_if_modified(|state| {
            state.archived_threads = vec!["x".repeat(240 * 1024 - 20)];
            false
        });
        assert!(super::super::metadata_fits(&updates.snapshots.borrow()));
        let initial = projected(&updates);
        assert_eq!(
            updates
                .set_read_state(thread, initial.revision.clone(), ReadOperation::Unread)
                .await,
            ReadStateResult::Unavailable {
                reason: ReadUnavailable::Storage
            }
        );
        assert_eq!(projected(&updates), initial);
        updates.snapshots.send_if_modified(|state| {
            state.archived_threads.clear();
            false
        });
        updates.remember(Drafts::default());
        drop(updates);
        writer.await.unwrap().unwrap();
        assert!(
            Store::open(dir.path().into())
                .unwrap()
                .1
                .read_receipts
                .is_empty()
        );
    }

    #[tokio::test]
    async fn continuous_edits_do_not_postpone_the_first_save() {
        use super::super::Profile;
        use assistant_protocol::Drafts;
        use std::sync::Arc;
        let dir = tempfile::tempdir().unwrap();
        let (updates, writer) = Profile::open(dir.path().into())
            .await
            .unwrap()
            .start(Arc::new(|| None));
        let path = dir.path().join("drafts.json");
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while !path.exists() {
                updates.remember(Drafts::default());
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("continuous edits must not restart the coalescing deadline");
        drop(updates);
        writer.await.unwrap().unwrap();
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn unavailable_head_during_replacement_still_acknowledges_saved_receipt() {
        use super::super::Profile;
        use assistant_protocol::ReadStateResult;
        use std::{fs::File, os::windows::fs::OpenOptionsExt, sync::Arc};
        let dir = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let (heads, feed) = tokio::sync::watch::channel(TerminalHeads::from([(
            thread.clone(),
            TerminalHead::Known(Some("one".into())),
        )]));
        let (updates, writer) = Profile::open(dir.path().into())
            .await
            .unwrap()
            .start_with_heads(Arc::new(|| None), feed);
        let first = projected(&updates);
        assert!(matches!(
            updates
                .set_read_state(thread.clone(), first.revision, ReadOperation::Unread)
                .await,
            ReadStateResult::Saved { .. }
        ));
        let reader = File::options()
            .read(true)
            .share_mode(1)
            .open(dir.path().join("drafts.json"))
            .unwrap();
        let before = projected(&updates);
        let pending = updates.clone();
        let id = thread.clone();
        let task = tokio::spawn(async move {
            pending
                .set_read_state(id, before.revision, ReadOperation::Read)
                .await
        });
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while std::fs::read_dir(dir.path()).unwrap().count() < 3 {
                tokio::time::sleep(std::time::Duration::from_millis(1)).await;
            }
        })
        .await
        .unwrap();
        heads.send_modify(|map| {
            map.insert(thread, TerminalHead::Unavailable("new-uncertainty".into()));
        });
        drop(reader);
        assert!(matches!(task.await.unwrap(), ReadStateResult::Saved { .. }));
        assert!(matches!(
            updates.read_snapshot().states[0],
            ReadStatus::Unavailable { .. }
        ));
        drop(updates);
        writer.await.unwrap().unwrap();
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn completion_during_save_stays_unread_after_saved_ack_and_restart() {
        use super::super::{Profile, Store};
        use assistant_protocol::ReadStateResult;
        use std::{fs::File, os::windows::fs::OpenOptionsExt, sync::Arc};
        let dir = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let (heads, feed) = tokio::sync::watch::channel(TerminalHeads::from([(
            thread.clone(),
            TerminalHead::Known(Some("one".into())),
        )]));
        let (updates, writer) = Profile::open(dir.path().into())
            .await
            .unwrap()
            .start_with_heads(Arc::new(|| None), feed);
        let first = projected(&updates);
        assert!(matches!(
            updates
                .set_read_state(thread.clone(), first.revision, ReadOperation::Unread)
                .await,
            ReadStateResult::Saved { .. }
        ));
        let reader = File::options()
            .read(true)
            .share_mode(1)
            .open(dir.path().join("drafts.json"))
            .unwrap();
        let before = projected(&updates);
        let pending = updates.clone();
        let id = thread.clone();
        let task = tokio::spawn(async move {
            pending
                .set_read_state(id, before.revision, ReadOperation::Read)
                .await
        });
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while std::fs::read_dir(dir.path()).unwrap().count() < 3 {
                tokio::time::sleep(std::time::Duration::from_millis(1)).await;
            }
        })
        .await
        .unwrap();
        heads.send_modify(|map| {
            map.insert(thread.clone(), TerminalHead::Known(Some("two".into())));
        });
        drop(reader);
        let ReadStateResult::Saved { state: saved } = task.await.unwrap() else {
            panic!("replacement should succeed")
        };
        assert_eq!(saved.attention, ReadAttention::Result);
        assert_eq!(saved.revision.terminal.as_deref(), Some("two"));
        assert_eq!(projected(&updates), saved);
        drop(updates);
        writer.await.unwrap().unwrap();
        let (_, reopened) = Store::open(dir.path().into()).unwrap();
        assert_eq!(
            reopened.read_receipts[&thread].acknowledged.as_deref(),
            Some("one")
        );
        assert_eq!(
            state(&heads.borrow(), &reopened.read_receipts, &thread)
                .unwrap()
                .attention,
            ReadAttention::Result
        );
    }
}
