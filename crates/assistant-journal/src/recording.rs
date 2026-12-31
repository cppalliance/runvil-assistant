//! One turn's exclusive recording and durable publication barriers.

use std::sync::Arc;

use assistant_protocol::TurnEvent;
use runvil_journal::{Error, StreamBatch, StreamJournal, StreamWriter};
use tokio::sync::Mutex;

use crate::{Record, Replay, STORAGE};

/// Exclusive recording of an admitted turn. Dropping it never retries work.
/// A cancelled write consumes its lease; subsequent writes fail closed.
pub struct Recording {
    pub(crate) writer: Option<Box<StreamWriter>>,
    pub(crate) backend: Arc<dyn StreamJournal>,
    pub(crate) gate: Arc<Mutex<()>>,
    pub(crate) replay: Replay,
    pub(crate) prior: Option<String>,
}

impl Recording {
    /// Replay this turn from its first public event.
    #[must_use]
    pub fn replay(&self) -> Replay {
        self.replay.clone()
    }

    /// Latest committed model history, for restoring this newly admitted turn.
    #[must_use]
    pub fn prior_checkpoint(&self) -> Option<&str> {
        self.prior.as_deref()
    }

    /// Persist a public event. Success is a storage barrier, not permission to
    /// execute a tool. A terminal event seals the turn atomically.
    /// Transient previews and tool progress are deliberately not persisted.
    ///
    /// # Errors
    /// Storage failure blocks acknowledgment and further dispatch. A failed or
    /// cancelled write may already be committed; recovery never retries work.
    pub async fn event(&mut self, event: &TurnEvent) -> Result<(), &'static str> {
        if matches!(
            event,
            TurnEvent::Preview { .. } | TurnEvent::ToolProgress { .. }
        ) {
            return Ok(());
        }
        self.append(Record::Event(event.clone()), None, event.is_terminal())
            .await
    }

    /// Persist private conversation state before acknowledging the next step.
    ///
    /// # Errors
    /// Has the same fail-closed storage and cancellation contract as `event`.
    pub async fn checkpoint(&mut self, state: String) -> Result<(), &'static str> {
        self.append(Record::Checkpoint, Some(state), false).await
    }

    async fn append(
        &mut self,
        record: Record,
        private: Option<String>,
        terminal: bool,
    ) -> Result<(), &'static str> {
        let batch = batch(&record, private, terminal)?;
        let guard = Arc::clone(&self.gate).lock_owned().await;
        let writer = self.writer.take().ok_or(STORAGE)?;
        let backend = Arc::clone(&self.backend);
        let (send, receive) = tokio::sync::oneshot::channel();
        tokio::task::spawn_blocking(move || {
            let result = commit(backend.as_ref(), writer, &batch);
            drop(backend);
            // If the async caller disappeared, release its returned writer
            // before releasing the gate that lets close remove the directory.
            let _ = send.send(result);
            drop(guard);
        })
        .await
        .map_err(|_| STORAGE)?;
        let (writer, result) = receive.await.map_err(|_| STORAGE)?;
        self.writer = writer;
        result.map(|_| ())
    }
}

pub(crate) fn batch(
    record: &Record,
    private: Option<String>,
    terminal: bool,
) -> Result<StreamBatch, &'static str> {
    let mut batch = StreamBatch::new(
        uuid::Uuid::new_v4()
            .to_string()
            .parse()
            .map_err(|_| STORAGE)?,
        serde_json::to_string(record).map_err(|_| STORAGE)?,
    );
    batch.private = private;
    batch.terminal = terminal.then(|| "closed".to_owned());
    Ok(batch)
}

// A receipt is resolved only after releasing uncertain ownership. Reacquire an
// unfinished run before inspecting its receipt; a sealed run cannot change.
pub(crate) fn commit(
    journal: &dyn StreamJournal,
    mut writer: Box<StreamWriter>,
    batch: &StreamBatch,
) -> (
    Option<Box<StreamWriter>>,
    Result<runvil_journal::Cursor, &'static str>,
) {
    let run = writer.id();
    match writer.commit(batch) {
        Ok(receipt) => (Some(writer), Ok(receipt.last)),
        Err(Error::CommitUnknown { .. }) => {
            drop(writer);
            let writer = match journal.resume(run) {
                Ok(writer) => Some(writer),
                Err(Error::Ended(_)) => None,
                Err(_) => return (None, Err(STORAGE)),
            };
            let receipt = journal
                .receipt(run, &batch.id)
                .map_err(|_| STORAGE)
                .and_then(|receipt| receipt.ok_or(STORAGE))
                .map(|receipt| receipt.last);
            if receipt.is_err() {
                (None, receipt)
            } else {
                (writer, receipt)
            }
        }
        Err(_) => (None, Err(STORAGE)),
    }
}
