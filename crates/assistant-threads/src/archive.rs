//! Open and enumerate app-owned conversation directories without a second index.

use std::collections::VecDeque;
use std::io;
use std::path::Path;
use std::sync::Arc;

use assistant_protocol::{HistoricalTurn, TurnKey};
use runvil_journal::Journal;

use crate::{
    Thread, Threads, Turn,
    journal::{self, Saved},
};

/// A finite transcript read, independent of the live registry lock.
pub struct History {
    journals: VecDeque<std::sync::Weak<Journal>>,
    turns: VecDeque<Saved>,
    current: Option<std::sync::Weak<Journal>>,
    excluded: Vec<TurnKey>,
}
impl History {
    /// Read the next completed turn without executing any recorded work.
    ///
    /// # Errors
    /// Returns a safe diagnosis if the saved transcript cannot be read.
    pub async fn next(&mut self) -> Result<Option<HistoricalTurn>, &'static str> {
        loop {
            if let Some(saved) = self.turns.pop_front() {
                if !saved.terminal
                    || self
                        .excluded
                        .iter()
                        .any(|key| key.thread == saved.input.thread && key.id == saved.input.id)
                {
                    continue;
                }
                let Some(journal) = self.current.as_ref().ok_or(journal::STORAGE)?.upgrade() else {
                    continue;
                };
                return journal::events(&journal.reader(), &saved).await.map(Some);
            }
            let Some(weak) = self.journals.pop_front() else {
                return Ok(None);
            };
            let Some(journal) = weak.upgrade() else {
                continue;
            };
            self.turns = journal::saved(&journal).await?.into();
            self.current = Some(weak);
        }
    }
}

impl Threads {
    /// Capture the journals to inspect, excluding turns being resumed live.
    #[must_use]
    pub fn history(&self, excluded: Vec<TurnKey>) -> History {
        let mut entries: Vec<_> = self.entries.iter().collect();
        entries.sort_by_key(|(id, _)| *id);
        History {
            journals: entries
                .into_iter()
                .map(|(_, thread)| Arc::downgrade(&thread.journal))
                .collect(),
            turns: VecDeque::new(),
            current: None,
            excluded,
        }
    }

    /// Open one journal per chat and settle cold interrupted turns.
    /// Models, Plugins and permissions are never resumed from disk.
    ///
    /// # Errors
    /// Returns filesystem or journal errors; existing files are never replaced.
    pub async fn open(path: &Path) -> io::Result<Self> {
        let root = path.to_owned();
        let directory = root.clone();
        let paths = tokio::task::spawn_blocking(
            move || -> io::Result<Vec<(String, std::path::PathBuf)>> {
                std::fs::create_dir_all(&directory)?;
                let mut paths = Vec::new();
                for entry in std::fs::read_dir(&directory)? {
                    let entry = entry?;
                    if !entry.file_type()?.is_dir() {
                        continue;
                    }
                    let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                        continue;
                    };
                    if uuid::Uuid::parse_str(&name).is_ok() {
                        paths.push((name, entry.path()));
                    }
                }
                paths.sort();
                Ok(paths)
            },
        )
        .await
        .map_err(io::Error::other)??;
        let mut threads = Self::memory();
        threads.root = Some(root);
        for (name, path) in paths {
            if !path.join("journal.sqlite").exists() {
                if std::fs::read_dir(&path)?.next().is_none() {
                    continue;
                }
                return Err(io::Error::other("Conversation journal is missing"));
            }
            let journal = Arc::new(
                Journal::open_existing(path.join("journal.sqlite"))
                    .await
                    .map_err(io::Error::other)?,
            );
            let initialized = journal
                .status(
                    journal::STREAM.parse().map_err(io::Error::other)?,
                    journal::INITIALIZATION.parse().map_err(io::Error::other)?,
                )
                .await
                .map_err(io::Error::other)?;
            if initialized.is_none_or(|status| status.terminal.is_none()) {
                continue;
            }
            journal::settle(&journal).await.map_err(io::Error::other)?;
            let saved = journal::saved(&journal)
                .await
                .map_err(io::Error::other)?
                .pop();
            let identity = saved
                .as_ref()
                .map_or(name.as_str(), |saved| saved.input.thread.as_str())
                .to_owned();
            if uuid::Uuid::parse_str(&identity).ok() != uuid::Uuid::parse_str(&name).ok() {
                return Err(io::Error::other(
                    "Conversation identity does not match its directory",
                ));
            }
            let latest = saved.map(|saved| Turn::archived(&journal, saved));
            threads.entries.insert(
                identity,
                Thread {
                    conversation: Arc::default(),
                    journal,
                    latest,
                },
            );
        }
        Ok(threads)
    }
}
