//! Durable Assistant turns over Runvil's journal. Core owns admission, leases,
//! transactions and receipts; this crate owns transcript encoding and the policy
//! that interrupted work is reported, never executed during recovery.
//!
//! ## Invariants
//!
//! - **Role:** Tier 1: Adapters & Storage - durable turn admission, milestone
//!   recording (`Recording`), and transcript replay (`Journal`) over
//!   `runvil-journal`.
//! - **Allowed workspace dependencies:** `assistant-protocol` for public wire
//!   transcript records; live execution and multi-chat lifetimes live in higher
//!   tiers.
//! - **Core guarantees:** Runs synchronous `runvil-journal` operations on
//!   Tokio's blocking pool serialized per `Journal`. Commits `TurnInput`
//!   admission before external dispatch and records confirmed `TurnEvent`
//!   milestones before continuing. Reconciliation reports uncheckpointed turns
//!   as interrupted without repeating external effects, and replay surfaces
//!   only durable public events.
//!
//! ```no_run
//! # async fn example() -> Result<(), Box<dyn std::error::Error>> {
//! use assistant_journal::Journal;
//! use assistant_protocol::{TurnEvent, TurnInput};
//! let journal = Journal::open_or_create("chat/journal.sqlite".into()).await?;
//! let input = TurnInput { id: "request-1".into(), ..TurnInput::default() };
//! let mut recording = journal.admit(&input).await?;
//! // Only after admission succeeds may this request start external work.
//! recording.event(&TurnEvent::Stopped { id: input.id }).await?;
//! drop(recording);
//! journal.close().await?;
//! # Ok(()) }
//! ```

mod recording;
mod recovery;

pub use recording::Recording;

use std::io;
use std::num::NonZeroU32;
use std::path::PathBuf;
use std::sync::Arc;

use assistant_protocol::{HistoricalTurn, TurnEvent, TurnInput};
use runvil_journal::{Cursor, MemoryJournal, RunId, SqliteJournal, StreamJournal};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

/// Safe storage diagnosis for a turn. A failed operation may have committed;
/// stop dispatch and use a new request identity after inspecting recovery.
pub const STORAGE: &str = "Could not save this conversation. No further work was started.";
/// Safe storage diagnosis for a failed read. Retrying the read does not affect
/// saved turns; callers choose how to expose that retry.
pub const READ_STORAGE: &str = "Could not read the saved conversation.";
const STREAM: &str = "chat";
const INITIALIZATION: &str = "assistant.initialize";
const PAGE_SIZE: NonZeroU32 = NonZeroU32::new(64).expect("nonzero page size");

#[derive(Serialize, Deserialize)]
#[serde(tag = "record", content = "value")]
enum Record {
    Input(Box<TurnInput>),
    Event(TurnEvent),
    Checkpoint,
}

/// One conversation's storage. Disposable memory and persistent files are
/// explicit choices. Synchronous Core calls run only in Tokio's blocking pool.
pub struct Journal {
    backend: Arc<dyn StreamJournal>,
    gate: Arc<Mutex<()>>,
}

/// A position in one turn's public transcript, independent of any live task.
#[derive(Clone)]
pub struct Replay {
    run: RunId,
    after: Cursor,
}

/// A saved turn's public input and replay boundary.
pub struct SavedTurn {
    /// Submitted input, including captured chat guidance but excluding project
    /// instructions. This is read-only history, never a current preference.
    pub input: TurnInput,
    /// Position immediately after the input, before the first event.
    pub replay: Replay,
    /// Number of public events, excluding checkpoint records.
    pub count: u32,
    /// Whether a final event was committed.
    pub terminal: bool,
    /// Recorded duration when an answer supplied one.
    pub elapsed_ms: u32,
}

/// A bounded replay read. Checkpoints advance the cursor without adding events.
pub struct Page {
    /// Public events from this turn only.
    pub events: Vec<TurnEvent>,
    /// Position to pass to the next read.
    pub next: Replay,
    /// Whether the read moved past any records.
    pub advanced: bool,
}

pub(crate) async fn run_gated<T: Send + 'static>(
    gate: &Arc<Mutex<()>>,
    backend: &Arc<dyn StreamJournal>,
    work: impl FnOnce(&dyn StreamJournal) -> T + Send + 'static,
) -> Option<T> {
    let guard = Arc::clone(gate).lock_owned().await;
    let backend = Arc::clone(backend);
    let (send, receive) = tokio::sync::oneshot::channel();
    tokio::task::spawn_blocking(move || {
        let result = work(backend.as_ref());
        drop(backend);
        // If the async caller disappeared, release any returned handle before
        // releasing the gate that lets close remove the directory or lets the
        // next operation resume the run.
        let _ = send.send(result);
        drop(guard);
    })
    .await
    .ok()?;
    receive.await.ok()
}

impl Journal {
    /// Create an empty, disposable pure-Rust journal.
    #[must_use]
    pub fn memory() -> Self {
        Self::from_backend(MemoryJournal::new())
    }

    fn from_backend(backend: impl StreamJournal + 'static) -> Self {
        Self {
            backend: Arc::new(backend),
            gate: Arc::new(Mutex::new(())),
        }
    }

    /// Open or create a journal file and finish its initialization marker.
    /// Existing journals also mark interrupted turns failed without executing
    /// work. The parent directory must already exist. Existing incompatible
    /// schemas fail without overwriting the file.
    ///
    /// # Errors
    /// Returns the underlying Core or filesystem diagnosis. Recovery may have
    /// committed interruption records before a later error; retrying this open
    /// is safe.
    pub async fn open_or_create(path: PathBuf) -> io::Result<Self> {
        tokio::task::spawn_blocking(move || {
            let journal =
                Self::from_backend(SqliteJournal::open_or_create(&path).map_err(io::Error::other)?);
            recovery::initialize(journal.backend.as_ref()).map_err(io::Error::other)?;
            recovery::settle(journal.backend.as_ref()).map_err(io::Error::other)?;
            Ok(journal)
        })
        .await
        .map_err(io::Error::other)?
    }

    /// Open an existing journal and mark interrupted turns failed, without
    /// executing work. `None` means initialization never completed. Never
    /// creates a missing file or upgrades an incompatible Core schema.
    ///
    /// # Errors
    /// Returns the underlying storage diagnosis. Recovery may have committed
    /// interruption records before a later error; retrying this open is safe.
    pub async fn open_existing(path: PathBuf) -> io::Result<Option<Self>> {
        tokio::task::spawn_blocking(move || {
            let journal =
                Self::from_backend(SqliteJournal::open_existing(&path).map_err(io::Error::other)?);
            if !recovery::initialized(journal.backend.as_ref()).map_err(io::Error::other)? {
                return Ok(None);
            }
            recovery::settle(journal.backend.as_ref()).map_err(io::Error::other)?;
            Ok(Some(journal))
        })
        .await
        .map_err(io::Error::other)?
    }

    async fn blocking<T: Send + 'static>(
        &self,
        error: &'static str,
        work: impl FnOnce(&dyn StreamJournal) -> Result<T, &'static str> + Send + 'static,
    ) -> Result<T, &'static str> {
        run_gated(&self.gate, &self.backend, work)
            .await
            .ok_or(error)?
    }

    /// Admit a fresh request and record its input before allowing execution.
    /// Reconciles interrupted prior work, strips project instructions, preserves
    /// captured chat guidance for inspection, and carries the prior private
    /// checkpoint into the new turn.
    ///
    /// # Errors
    /// IDs are scoped to this conversation journal. Duplicate or conflicting
    /// IDs never grant a recording. Storage failure
    /// may already reserve the ID; never retry external work with that ID.
    /// Cancelling admission also may reserve it. Reopen or inspect the journal
    /// and submit a new ID after recovery.
    pub async fn admit(&self, input: &TurnInput) -> Result<Recording, &'static str> {
        if input.id == INITIALIZATION {
            return Err("Invalid request identifier.");
        }
        let mut input = input.clone();
        input.instructions = None;
        let backend = Arc::clone(&self.backend);
        let gate = Arc::clone(&self.gate);
        self.blocking(STORAGE, move |journal| {
            recovery::admit(journal, input, backend, gate)
        })
        .await
    }

    /// Whether this conversation has durably reserved a submission identity.
    /// Includes admission before its first public record, live turns and ended
    /// turns. `true` says nothing about execution or completion. This read never
    /// admits, resumes, or settles work.
    ///
    /// The read waits for this journal's already-dispatched storage operations,
    /// including cancelled admission. `false` is only a point-in-time result;
    /// callers must serialize any dependent recovery decision with new admission.
    /// Never use absence as permission to replay an uncertain submission.
    ///
    /// # Errors
    /// Rejects blank or reserved identities. Storage errors leave presence
    /// unknown; defer recovery instead of treating them as absence.
    ///
    /// ```
    /// # async fn example() -> Result<(), &'static str> {
    /// let journal = assistant_journal::Journal::memory();
    /// assert!(!journal.contains_submission("draft-1").await?);
    /// # Ok(()) }
    /// ```
    pub async fn contains_submission(&self, id: &str) -> Result<bool, &'static str> {
        if id == INITIALIZATION {
            return Err("Invalid request identifier.");
        }
        let id = id.parse().map_err(|_| "Invalid request identifier.")?;
        self.blocking(READ_STORAGE, move |journal| {
            journal
                .status(&STREAM.parse().map_err(|_| READ_STORAGE)?, &id)
                .map(|status| status.is_some())
                .map_err(|_| READ_STORAGE)
        })
        .await
    }

    /// Read saved turn summaries without executing work or holding a Core view.
    ///
    /// # Errors
    /// Returns a safe diagnosis for unreadable or inconsistent history.
    pub async fn turns(&self) -> Result<Vec<SavedTurn>, &'static str> {
        self.blocking(READ_STORAGE, |journal| {
            recovery::saved(journal).map_err(|_| READ_STORAGE)
        })
        .await
    }

    /// Read at most 64 stored records for this turn. Private checkpoints never
    /// cross this boundary; the returned cursor also skips checkpoint records.
    ///
    /// # Errors
    /// Returns a safe diagnosis for missing or inconsistent history.
    pub async fn read(&self, replay: &Replay) -> Result<Page, &'static str> {
        let replay = replay.clone();
        self.blocking(READ_STORAGE, move |journal| {
            let reader = journal
                .reader(&STREAM.parse().map_err(|_| READ_STORAGE)?)
                .map_err(|_| READ_STORAGE)?;
            let page = reader
                .read(Some(&replay.after), PAGE_SIZE)
                .map_err(|_| READ_STORAGE)?;
            let mut events = Vec::new();
            let mut next = replay.after.clone();
            for fact in page.facts {
                if fact.run != replay.run {
                    break;
                }
                next = fact.cursor;
                if let Record::Event(event) =
                    serde_json::from_str(&fact.value).map_err(|_| READ_STORAGE)?
                {
                    events.push(event);
                }
            }
            Ok(Page {
                advanced: replay.after != next,
                next: Replay {
                    run: replay.run,
                    after: next,
                },
                events,
            })
        })
        .await
    }

    /// Load exactly the public events described by a saved turn.
    ///
    /// # Errors
    /// Returns a safe diagnosis if that transcript cannot be read completely.
    pub async fn events(&self, saved: &SavedTurn) -> Result<HistoricalTurn, &'static str> {
        let mut replay = saved.replay.clone();
        let mut events = Vec::new();
        while events.len() < saved.count as usize {
            let page = self.read(&replay).await?;
            events.extend(page.events);
            if !page.advanced {
                break;
            }
            replay = page.next;
        }
        if events.len() != saved.count as usize {
            return Err(READ_STORAGE);
        }
        Ok(HistoricalTurn {
            input: saved.input.clone(),
            events,
            elapsed_ms: saved.elapsed_ms,
        })
    }

    /// Wait for dispatched storage operations, then release the journal on the
    /// blocking pool. Stop external work and drop all recordings first; this
    /// method waits for storage only. A cancelled read, admission, or commit
    /// cannot race successful completion.
    ///
    /// # Errors
    /// Reports a failed blocking task or an active `Recording` handle that
    /// still references this journal. Do not remove the directory on failure.
    pub async fn close(self) -> io::Result<()> {
        let guard = self.gate.lock_owned().await;
        tokio::task::spawn_blocking(move || {
            let result = if Arc::strong_count(&self.backend) == 1 {
                Ok(())
            } else {
                Err(io::Error::other("Conversation recording is still in use"))
            };
            drop(self.backend);
            drop(guard);
            result
        })
        .await
        .map_err(io::Error::other)?
    }
}

#[cfg(test)]
mod tests;
