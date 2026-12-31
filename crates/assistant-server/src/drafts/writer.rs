//! One profile writer for coalesced drafts and acknowledged receipt edits.

use super::{State, Store, UnsavedDrafts, read_state};
use assistant_protocol::{ReadOperation, ReadRevision, ReadStateResult, ReadUnavailable};
use assistant_threads::TerminalHeads;
use std::io;
use tokio::sync::{mpsc, oneshot, watch};

pub(super) enum Command {
    Set {
        thread: String,
        expected: ReadRevision,
        operation: ReadOperation,
        reply: oneshot::Sender<ReadStateResult>,
    },
    Delete {
        thread: String,
        reply: oneshot::Sender<()>,
    },
}

async fn save(store: Option<Store>, state: State) -> io::Result<(Option<Store>, io::Result<()>)> {
    let Some(store) = store else {
        return Ok((None, Ok(())));
    };
    tokio::task::spawn_blocking(move || {
        let result = store.save(&state);
        (Some(store), result)
    })
    .await
    .map_err(io::Error::other)
}

pub(super) async fn run(
    mut store: Option<Store>,
    snapshots: std::sync::Weak<watch::Sender<State>>,
    mut drafts: watch::Receiver<State>,
    mut commands: mpsc::Receiver<Command>,
    heads: watch::Receiver<TerminalHeads>,
    status: watch::Sender<bool>,
    changed: watch::Sender<()>,
) -> io::Result<()> {
    let mut receipts = drafts.borrow().read_receipts.clone();
    let mut dirty = false;
    let mut deadline = tokio::time::Instant::now();
    let mut drafts_closed = false;
    let mut commands_closed = false;
    let mut last_write = Ok(());
    loop {
        if drafts_closed && commands_closed {
            if dirty {
                let mut latest = drafts.borrow().clone();
                latest.read_receipts.clone_from(&receipts);
                (store, last_write) = save(store, latest).await?;
            }
            drop(store);
            return last_write.map_err(|error| io::Error::new(error.kind(), UnsavedDrafts(error)));
        }
        tokio::select! {
            command = commands.recv(), if !commands_closed => {
                let Some(command) = command else { commands_closed = true; continue; };
                let mut candidate = drafts.borrow().clone();
                candidate.read_receipts.clone_from(&receipts);
                match command {
                    Command::Set { thread, expected, operation, reply } => {
                        let before = match read_state::state(&heads.borrow(), &candidate.read_receipts, &thread) {
                            Ok(state) => state,
                            Err(reason) => { let _ = reply.send(ReadStateResult::Unavailable { reason }); continue; }
                        };
                        if before.revision != expected {
                            let _ = reply.send(ReadStateResult::Changed { state: before }); continue;
                        }
                        let receipt = read_state::edited(&before, operation, &candidate.read_receipts);
                        let applied = read_state::saved_state(before, &receipt);
                        candidate.read_receipts.insert(thread.clone(), receipt.clone());
                        if !super::metadata_fits(&candidate) {
                            let _ = reply.send(ReadStateResult::Unavailable { reason: ReadUnavailable::Storage });
                            continue;
                        }
                        (store, last_write) = save(store, candidate).await?;
                        let result = if last_write.is_ok() {
                            receipts.insert(thread.clone(), receipt.clone());
                            if let Some(snapshots) = snapshots.upgrade() {
                                snapshots.send_if_modified(|state| { state.read_receipts.insert(thread.clone(), receipt); false });
                            }
                            changed.send_replace(());
                            match read_state::state(&heads.borrow(), &receipts, &thread) {
                                Ok(state) => ReadStateResult::Saved { state },
                                Err(_) => ReadStateResult::Saved { state: applied },
                            }
                        } else { ReadStateResult::Unavailable { reason: ReadUnavailable::Storage } };
                        let _ = reply.send(result);
                    }
                    Command::Delete { thread, reply } => {
                        candidate.read_receipts.remove(&thread);
                        (store, last_write) = save(store, candidate).await?;
                        // Journal deletion is already confirmed. Even if cleanup failed,
                        // never let a later ordinary draft save reintroduce the receipt.
                        if let Some(snapshots) = snapshots.upgrade() {
                            snapshots.send_if_modified(|state| { state.read_receipts.remove(&thread); false });
                        }
                        receipts.remove(&thread);
                        changed.send_replace(());
                        let _ = reply.send(());
                    }
                }
                status.send_if_modified(|failed| { let next = last_write.is_err(); let changed = *failed != next; *failed = next; changed });
            }
            result = drafts.changed(), if !drafts_closed => {
                if result.is_err() { drafts_closed = true; } else {
                    drafts.borrow_and_update();
                    if !dirty { deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(150); }
                    dirty = true;
                }
            }
            () = tokio::time::sleep_until(deadline), if dirty => {
                let mut latest = drafts.borrow().clone();
                latest.read_receipts.clone_from(&receipts);
                (store, last_write) = save(store, latest).await?;
                dirty = false;
                status.send_if_modified(|failed| { let next = last_write.is_err(); let changed = *failed != next; *failed = next; changed });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::Profile;
    use super::*;
    use assistant_protocol::ReadStatus;
    use assistant_threads::TerminalHead;
    use std::sync::Arc;

    #[tokio::test]
    async fn capacity_rejection_and_writer_exit_never_report_a_saved_edit() {
        let thread = uuid::Uuid::new_v4().to_string();
        let (_heads, feed) = watch::channel(TerminalHeads::from([(
            thread.clone(),
            TerminalHead::Known(None),
        )]));
        let (updates, writer) = Profile::memory().start_with_heads(Arc::new(|| None), feed);
        let ReadStatus::Available { state } = updates.read_snapshot().states.remove(0) else {
            panic!("fixture")
        };
        for _ in 0..64 {
            let (reply, _receive) = oneshot::channel();
            updates
                .commands
                .try_send(Command::Set {
                    thread: thread.clone(),
                    expected: state.revision.clone(),
                    operation: ReadOperation::Unread,
                    reply,
                })
                .unwrap();
        }
        assert_eq!(
            updates
                .set_read_state(thread.clone(), state.revision.clone(), ReadOperation::Read)
                .await,
            ReadStateResult::Unavailable {
                reason: ReadUnavailable::Busy
            }
        );
        assert!(updates.snapshots.borrow().read_receipts.is_empty());
        writer.abort();
        assert!(writer.await.unwrap_err().is_cancelled());
        assert!(matches!(
            updates.read_snapshot().states[0],
            ReadStatus::Unavailable { .. }
        ));
        assert_eq!(
            updates
                .set_read_state(thread, state.revision, ReadOperation::Read)
                .await,
            ReadStateResult::Unavailable {
                reason: ReadUnavailable::Storage
            }
        );
    }

    #[tokio::test]
    async fn shutdown_flush_keeps_receipt_when_last_window_drops_before_save() {
        let directory = tempfile::tempdir().unwrap();
        let thread = uuid::Uuid::new_v4().to_string();
        let (_heads, feed) = watch::channel(TerminalHeads::from([(
            thread.clone(),
            TerminalHead::Known(None),
        )]));
        let (updates, writer) = Profile::open(directory.path().into())
            .await
            .unwrap()
            .start_with_heads(Arc::new(|| None), feed);
        let ReadStatus::Available { state } = updates.read_snapshot().states.remove(0) else {
            panic!("fixture")
        };
        updates.remember(serde_json::from_value(serde_json::json!({
            "items":[{"id":uuid::Uuid::new_v4().to_string(),"text":"latest unsent draft","model":"local","pinned":false}],
            "selected":0,"appearance":assistant_protocol::Appearance::default()
        })).unwrap());
        let (reply, receive) = oneshot::channel();
        updates
            .commands
            .try_send(Command::Set {
                thread: thread.clone(),
                expected: state.revision,
                operation: ReadOperation::Unread,
                reply,
            })
            .unwrap();
        drop(updates);
        writer.await.unwrap().unwrap();
        assert!(matches!(
            receive.await.unwrap(),
            ReadStateResult::Saved { .. }
        ));
        let (_, state) = super::super::Store::open(directory.path().into()).unwrap();
        assert!(state.read_receipts.contains_key(&thread));
        assert_eq!(state.items[0].text, "latest unsent draft");
        assert_eq!(state.selected, Some(0));
    }
}
