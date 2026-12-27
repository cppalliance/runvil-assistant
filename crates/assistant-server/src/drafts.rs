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

pub(super) type Updates = watch::Sender<Option<Drafts>>;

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
    let (tx, mut rx) = watch::channel(initial);
    let writer = tokio::spawn(async move {
        let Some(mut store) = store else {
            return Ok(());
        };
        while rx.changed().await.is_ok() {
            // Coalesce keystrokes while keeping the newest snapshot on close.
            tokio::time::sleep(std::time::Duration::from_millis(150)).await;
            let Some(drafts) = rx.borrow_and_update().clone() else {
                break;
            };
            store = tokio::task::spawn_blocking(move || {
                store.save(&drafts)?;
                Ok::<_, io::Error>(store)
            })
            .await??;
        }
        Ok(())
    });
    (tx, writer)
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
            updates.send_replace(Some(Drafts {
                selected: Some(0),
                items: vec![Draft {
                    text: text.into(),
                    model: "one".into(),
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
        assert!(updates.borrow().is_none());
        drop(updates);
        task.await.unwrap().unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), "broken");
    }
}
