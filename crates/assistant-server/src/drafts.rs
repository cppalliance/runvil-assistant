//! Store only unsent text and the user's choice of model.
//! Attachment bytes and completed exchanges never enter this file.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use tempfile::NamedTempFile;
use tokio::sync::watch;

use crate::protocol::Drafts;

const LIMIT: u64 = 768 * 1024;

struct Store {
    root: PathBuf,
    _lease: File,
}

impl Store {
    fn open(root: PathBuf) -> io::Result<(Self, Drafts)> {
        fs::create_dir_all(&root)?;
        let lease = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(root.join("drafts.lock"))?;
        lease.try_lock()?;
        let drafts = match File::open(root.join("drafts.json")) {
            Ok(file) => {
                let mut bytes = Vec::new();
                file.take(LIMIT + 1).read_to_end(&mut bytes)?;
                if bytes.len() as u64 > LIMIT {
                    return Err(io::Error::other("Draft data exceeds the storage limit."));
                }
                serde_json::from_slice(&bytes)?
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => Drafts::default(),
            Err(error) => return Err(error),
        };
        Ok((
            Self {
                root,
                _lease: lease,
            },
            drafts,
        ))
    }

    fn save(&self, drafts: &Drafts) -> io::Result<()> {
        let mut file = NamedTempFile::new_in(&self.root)?;
        serde_json::to_writer(&mut file, drafts)?;
        file.flush()?;
        file.as_file().sync_all()?;
        file.persist(self.root.join("drafts.json"))?;
        Ok(())
    }
}

pub(super) type Snapshots = watch::Sender<Option<Drafts>>;

#[derive(Clone)]
pub(super) struct Updates {
    pub(super) snapshots: Snapshots,
    pub(super) failure: watch::Receiver<bool>,
}

/// The UI can keep running in memory when another instance holds the lease,
/// or when existing data is unreadable. Never replace such data.
pub(super) async fn start(
    path: Option<&Path>,
) -> (Updates, tokio::task::JoinHandle<io::Result<()>>) {
    let (store, initial) = if let Some(root) = path {
        let path = root.to_path_buf();
        match tokio::task::spawn_blocking(move || Store::open(path)).await {
            Ok(Ok((store, drafts))) => (Some(store), Some(drafts)),
            _ => (None, None),
        }
    } else {
        (None, Some(Drafts::default()))
    };
    let (snapshots, mut rx) = watch::channel(initial);
    let (status, failure) = watch::channel(false);
    let writer = tokio::spawn(async move {
        let Some(mut store) = store else {
            return Ok(());
        };
        let mut last_write = Ok(());
        while rx.changed().await.is_ok() {
            // Coalesce keystrokes while keeping the newest snapshot on close.
            tokio::time::sleep(std::time::Duration::from_millis(150)).await;
            let Some(drafts) = rx.borrow_and_update().clone() else {
                break;
            };
            // Keep the lease even on failure. The next edit can safely retry
            // with the latest snapshot without reopening a stale file.
            (store, last_write) = tokio::task::spawn_blocking(move || {
                let result = store.save(&drafts);
                (store, result)
            })
            .await?;
            status.send_if_modified(|failed| {
                let changed = *failed != last_write.is_err();
                *failed = last_write.is_err();
                changed
            });
        }
        last_write
    });
    (Updates { snapshots, failure }, writer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::Draft;

    #[tokio::test]
    async fn close_flushes_latest_draft_and_respects_the_writer_lease() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = start(Some(dir.path())).await;
        assert!(Store::open(dir.path().into()).is_err());
        for text in ["early", "final"] {
            updates.snapshots.send_replace(Some(Drafts {
                selected: Some(0),
                items: vec![Draft {
                    text: text.into(),
                    model: "one".into(),
                    title: None,
                    effort: None,
                }],
            }));
        }
        drop(updates);
        task.await.unwrap().unwrap();
        let (store, drafts) = Store::open(dir.path().into()).unwrap();
        assert_eq!(drafts.items[0].text, "final");
        store.save(&Drafts::default()).unwrap();
        drop(store);
        assert!(Store::open(dir.path().into()).unwrap().1.items.is_empty());
    }

    #[tokio::test]
    async fn invalid_files_are_left_intact() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        fs::write(&path, "broken").unwrap();
        let (updates, task) = start(Some(dir.path())).await;
        assert!(updates.snapshots.borrow().is_none());
        drop(updates);
        task.await.unwrap().unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), "broken");
    }

    #[tokio::test]
    async fn a_failed_write_keeps_the_lease_and_retries_the_latest_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        let (mut updates, task) = start(Some(dir.path())).await;
        fs::create_dir(&path).unwrap();
        updates.snapshots.send_replace(Some(Drafts::default()));
        updates.failure.changed().await.unwrap();
        assert!(*updates.failure.borrow_and_update());
        fs::remove_dir(&path).unwrap();
        assert!(Store::open(dir.path().into()).is_err());
        updates.snapshots.send_replace(Some(Drafts {
            selected: Some(0),
            items: vec![Draft {
                text: "latest".into(),
                model: "local".into(),
                title: None,
                effort: None,
            }],
        }));
        updates.failure.changed().await.unwrap();
        assert!(!*updates.failure.borrow_and_update());
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, drafts) = Store::open(dir.path().into()).unwrap();
        assert_eq!(drafts.items[0].text, "latest");
    }

    #[test]
    fn drafts_saved_before_renaming_still_open() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("drafts.json"),
            r#"{"items":[{"text":"original","model":"one"}],"selected":0}"#,
        )
        .unwrap();
        let (store, mut drafts) = Store::open(dir.path().into()).unwrap();
        assert_eq!(drafts.items[0].title, None);
        drafts.items[0].title = Some("A new name".into());
        store.save(&drafts).unwrap();
        drop(store);
        let (_, updated) = Store::open(dir.path().into()).unwrap();
        assert_eq!(updated.items[0].title.as_deref(), Some("A new name"));
        assert_eq!(updated.items[0].text, "original");
    }
}
