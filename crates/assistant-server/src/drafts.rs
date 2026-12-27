//! Store unsent drafts and the folders chosen in the native dialog.
//! Attachment bytes and completed exchanges never enter this file.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;
use tokio::sync::watch;

use assistant_protocol::{Appearance, Draft, Drafts, Project};

const LIMIT: u64 = 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Folder {
    id: String,
    name: String,
    path: PathBuf,
}

impl Folder {
    fn summary(&self) -> Project {
        Project {
            id: self.id.clone(),
            name: self.name.clone(),
        }
    }
}

// Only Rust can update the registered paths. Keep the original draft
// fields at the top level so existing installations reopen as before.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    #[serde(skip)]
    editor: Arc<()>,
    items: Vec<Draft>,
    selected: Option<u32>,
    #[serde(default)]
    appearance: Appearance,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    projects: Vec<Folder>,
}

pub(super) fn directory(path: &Path) -> io::Result<PathBuf> {
    let path = path.canonicalize()?;
    if !path.is_dir() || path.file_name().is_none() || path.to_str().is_none() {
        return Err(io::Error::other("Select a project directory."));
    }
    Ok(path)
}

struct Store {
    root: PathBuf,
    _lease: File,
}

impl Store {
    fn open(root: PathBuf) -> io::Result<(Self, State)> {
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
            Err(error) if error.kind() == io::ErrorKind::NotFound => State::default(),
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

    fn save(&self, drafts: &State) -> io::Result<()> {
        let mut file = NamedTempFile::new_in(&self.root)?;
        serde_json::to_writer(&mut file, drafts)?;
        if file.as_file().metadata()?.len() > LIMIT {
            return Err(io::Error::other("Draft data exceeds the storage limit."));
        }
        file.flush()?;
        file.as_file().sync_all()?;
        replace(file, &self.root.join("drafts.json"))
    }
}

// Windows readers can briefly deny delete sharing. Retry only the atomic
// replacement on the blocking writer, reusing the already synced file.
fn replace(mut file: NamedTempFile, path: &Path) -> io::Result<()> {
    let mut delays = [20, 40, 80, 160].into_iter();
    loop {
        let Err(failure) = file.persist(path) else {
            return Ok(());
        };
        // ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION.
        if !cfg!(windows) || !matches!(failure.error.raw_os_error(), Some(5 | 32 | 33)) {
            return Err(failure.error);
        }
        let Some(ms) = delays.next() else {
            return Err(failure.error);
        };
        file = failure.file;
        std::thread::sleep(std::time::Duration::from_millis(ms));
    }
}

pub(super) type Picker = Arc<dyn Fn() -> Option<PathBuf> + Send + Sync>;

#[derive(Clone)]
pub(super) struct Updates {
    editor: Arc<()>,
    snapshots: watch::Sender<Option<State>>,
    pub(super) failure: watch::Receiver<bool>,
    pub(super) pick: Picker,
}

impl Updates {
    /// Only the current window can replace the complete first-message snapshot.
    /// Changing writers alone must not trigger a disk write.
    pub(super) fn claim_drafts(&mut self) {
        self.editor = Arc::new(());
        self.snapshots.send_if_modified(|current| {
            if let Some(state) = current {
                state.editor = Arc::clone(&self.editor);
            }
            false
        });
    }

    /// Forget only the folder association. A repeated request after a
    /// lost acknowledgement is safe. No filesystem operation on the root.
    /// True means state is available and the project is now absent, even
    /// on retry. It does not confirm a disk write. False means unavailable.
    pub(super) fn remove_project(&self, id: &str) -> bool {
        let mut available = false;
        self.snapshots.send_if_modified(|current| {
            let Some(state) = current else { return false };
            available = true;
            let count = state.projects.len();
            state.projects.retain(|folder| folder.id != id);
            if state.projects.len() == count {
                return false;
            }
            state.appearance.pinned_projects.retain(|pin| pin != id);
            for draft in &mut state.items {
                if draft.project.as_deref() == Some(id) {
                    draft.project = None;
                }
            }
            true
        });
        available
    }

    pub(super) fn project(&self, id: &str) -> Option<assistant_chat::Project> {
        let state = self.snapshots.borrow();
        let folder = state
            .as_ref()?
            .projects
            .iter()
            .find(|folder| folder.id == id)?;
        Some(assistant_chat::Project::new(
            folder.name.clone(),
            folder.path.clone(),
        ))
    }

    pub(super) fn initial(&self) -> (Option<Drafts>, Vec<Project>) {
        let snapshot = self.snapshots.borrow();
        let Some(state) = snapshot.as_ref() else {
            return (None, Vec::new());
        };
        let drafts = Drafts {
            items: state.items.clone(),
            selected: state.selected,
            appearance: state.appearance.clone(),
        };
        (
            Some(drafts),
            state.projects.iter().map(Folder::summary).collect(),
        )
    }

    pub(super) fn remember(&self, drafts: Drafts) {
        self.snapshots.send_if_modified(|current| {
            let Some(state) = current else { return false };
            if !Arc::ptr_eq(&state.editor, &self.editor) {
                return false;
            }
            state.items = drafts.items;
            state.selected = drafts.selected;
            state.appearance = drafts.appearance;
            if !state.appearance.pinned_projects.is_empty() {
                // A queued draft update can still reference a removed project.
                let mut ids: std::collections::HashSet<_> = state
                    .projects
                    .iter()
                    .map(|project| project.id.as_str())
                    .collect();
                state
                    .appearance
                    .pinned_projects
                    .retain(|id| ids.remove(id.as_str()));
            }
            true
        });
    }

    /// Change only the label. Return the current summary even on a retry.
    /// An unavailable store or a rejected name leaves the old label intact.
    pub(super) fn rename_project(&self, id: &str, name: &str) -> Option<Project> {
        let name = name.trim();
        if name.len() > 1024 || !assistant_chat::Project::supports_label(name) {
            return None;
        }
        let mut result = None;
        self.snapshots.send_if_modified(|current| {
            let Some(state) = current else { return false };
            if state.projects.iter().any(|f| f.id != id && f.name == name) {
                return false;
            }
            let Some(index) = state.projects.iter().position(|f| f.id == id) else {
                return false;
            };
            let folder = &mut state.projects[index];
            if folder.name == name {
                result = Some(folder.summary());
                return false;
            }
            let original = std::mem::replace(&mut folder.name, name.to_owned());
            if !projects_fit(&state.projects) {
                state.projects[index].name = original;
                return false;
            }
            result = Some(state.projects[index].summary());
            true
        });
        result
    }

    pub(super) fn register(&self, path: PathBuf) -> io::Result<Project> {
        let mut result = None;
        self.snapshots.send_if_modified(|current| {
            let Some(state) = current else { return false };
            if let Some(folder) = state.projects.iter().find(|folder| folder.path == path) {
                result = Some(folder.summary());
                return false;
            }
            let Some(base) = path.file_name().and_then(|s| s.to_str()) else {
                return false;
            };
            if !assistant_chat::Project::supports_label(base) {
                return false;
            }
            let mut name = base.to_owned();
            let mut number = 1;
            while state.projects.iter().any(|folder| folder.name == name) {
                number += 1;
                name = format!("{base} ({number})");
            }
            let folder = Folder {
                id: uuid::Uuid::new_v4().to_string(),
                name,
                path,
            };
            result = Some(folder.summary());
            state.projects.push(folder);
            if !projects_fit(&state.projects) {
                state.projects.pop();
                result = None;
                return false;
            }
            true
        });
        result.ok_or_else(|| io::Error::other("Unable to add this project."))
    }
}

// Reserve the draft budget independently of project paths and labels.
fn projects_fit(projects: &[Folder]) -> bool {
    serde_json::to_vec(projects).is_ok_and(|data| data.len() <= 240 * 1024)
}

// Add context only if the last save is still failing at shutdown. Keep
// paths and draft contents out of the desktop's error dialog.
#[derive(Debug)]
struct UnsavedDrafts(io::Error);

impl std::fmt::Display for UnsavedDrafts {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("The latest draft changes could not be saved. Older drafts may still appear when you reopen the app.")
    }
}

impl std::error::Error for UnsavedDrafts {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(&self.0)
    }
}

pub(super) enum Storage {
    Memory,
    Unavailable,
    Directory(PathBuf),
}

/// The UI can keep running in memory when another instance holds the lease,
/// or when existing data is unreadable. Never replace such data.
pub(super) async fn start(storage: Storage) -> (Updates, tokio::task::JoinHandle<io::Result<()>>) {
    let (store, initial) = match storage {
        Storage::Memory => (None, Some(State::default())),
        Storage::Unavailable => (None, None),
        Storage::Directory(path) => {
            match tokio::task::spawn_blocking(move || Store::open(path)).await {
                Ok(Ok((store, drafts))) => (Some(store), Some(drafts)),
                _ => (None, None),
            }
        }
    };
    let editor = initial
        .as_ref()
        .map(|state| Arc::clone(&state.editor))
        .unwrap_or_default();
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
        last_write.map_err(|error| io::Error::new(error.kind(), UnsavedDrafts(error)))
    });
    (
        Updates {
            editor,
            snapshots,
            failure,
            pick: Arc::new(|| None),
        },
        writer,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn close_flushes_latest_draft_and_respects_the_writer_lease() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = start(Storage::Directory(dir.path().into())).await;
        assert!(Store::open(dir.path().into()).is_err());
        for text in ["early", "final"] {
            updates.remember(Drafts {
                selected: Some(0),
                appearance: Appearance::default(),
                items: vec![Draft {
                    text: text.into(),
                    model: "one".into(),
                    title: None,
                    effort: None,
                    project: None,
                    pinned: false,
                }],
            });
        }
        drop(updates);
        task.await.unwrap().unwrap();
        let (store, drafts) = Store::open(dir.path().into()).unwrap();
        assert_eq!(drafts.items[0].text, "final");
        store.save(&State::default()).unwrap();
        drop(store);
        assert!(Store::open(dir.path().into()).unwrap().1.items.is_empty());
    }

    #[tokio::test]
    async fn a_project_survives_draft_updates_and_can_only_come_from_the_desktop() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = start(Storage::Directory(dir.path().into())).await;
        let folder = directory(dir.path()).unwrap();
        let project = updates.register(folder.clone()).unwrap();
        updates.remember(Drafts::default());
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, state) = Store::open(dir.path().into()).unwrap();
        assert_eq!(state.projects[0].id, project.id);
        assert_eq!(state.projects[0].path, folder);
        let forged = r#"{"items":[],"selected":null,"projects":[]}"#;
        assert!(serde_json::from_str::<Drafts>(forged).is_err());
    }

    #[tokio::test]
    async fn forget_a_project_and_keep_its_drafts_even_if_the_window_disappears() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = start(Storage::Directory(dir.path().into())).await;
        let root = directory(dir.path()).unwrap();
        let project = updates.register(root).unwrap();
        let drafts = Drafts {
            selected: Some(0),
            appearance: Appearance::default(),
            items: vec![Draft {
                text: "Keep me".into(),
                model: "one".into(),
                project: Some(project.id.clone()),
                pinned: true,
                title: None,
                effort: None,
            }],
        };
        updates.remember(drafts);
        assert!(updates.project(&project.id).is_some());
        assert!(updates.remove_project(&project.id));
        assert!(updates.remove_project(&project.id));
        assert!(updates.project(&project.id).is_none());
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, state) = Store::open(dir.path().into()).unwrap();
        assert_eq!(state.selected, Some(0));
        assert_eq!(state.items[0].text, "Keep me");
        assert!(state.items[0].pinned);
        assert!(state.items[0].project.is_none());
        assert!(state.projects.is_empty());
    }

    #[tokio::test]
    async fn remember_pinned_projects_in_order_even_without_drafts() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = start(Storage::Directory(dir.path().into())).await;
        let a = updates.register(dir.path().join("A")).unwrap().id;
        let b = updates.register(dir.path().join("B")).unwrap().id;
        let mut drafts = Drafts::default();
        drafts.appearance.pinned_projects = vec![b.clone(), a.clone(), b.clone(), "missing".into()];
        updates.remember(drafts.clone());
        assert_eq!(
            updates.initial().0.unwrap().appearance.pinned_projects,
            [b.clone(), a.clone()]
        );
        assert!(updates.remove_project(&b));
        assert_eq!(
            updates.initial().0.unwrap().appearance.pinned_projects,
            std::slice::from_ref(&a)
        );
        updates.remember(drafts);
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, saved) = Store::open(dir.path().into()).unwrap();
        assert_eq!(saved.appearance.pinned_projects, [a]);
    }

    #[tokio::test]
    async fn rename_only_changes_the_label_and_is_safe_to_retry() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = start(Storage::Directory(dir.path().into())).await;
        let path = dir.path().join("Original");
        let first = updates.register(path.clone()).unwrap();
        let other = updates.register(dir.path().join("Other")).unwrap();
        assert!(updates.rename_project("missing", "new").is_none());
        for name in ["  ", " Other ", "abc\u{202e}", &"x".repeat(1025)] {
            assert!(updates.rename_project(&first.id, name).is_none());
        }
        assert_eq!(updates.register(path.clone()).unwrap().name, "Original");
        for name in [" Shared space ", "Shared space"] {
            let renamed = updates.rename_project(&first.id, name).unwrap();
            assert_eq!(renamed.id, first.id);
            assert_eq!(renamed.name, "Shared space");
        }
        assert!(updates.rename_project(&other.id, "Shared space").is_none());
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, saved) = Store::open(dir.path().into()).unwrap();
        assert_eq!(saved.projects[0].path, path);
        assert_eq!(saved.projects[0].id, first.id);
        assert_eq!(saved.projects[0].name, "Shared space");
        assert_eq!(saved.projects[1].name, "Other");
    }

    #[tokio::test]
    async fn existing_projects_can_still_be_removed_when_the_name_cannot_be_approved() {
        let dir = tempfile::tempdir().unwrap();
        let name = "old\u{202e}";
        let path = dir.path().join(name);
        let file = dir.path().join("drafts.json");
        let state = State {
            projects: vec![Folder {
                id: "old".into(),
                path: path.clone(),
                name: name.into(),
            }],
            ..State::default()
        };
        fs::write(&file, serde_json::to_vec(&state).unwrap()).unwrap();
        let (updates, task) = start(Storage::Directory(dir.path().into())).await;
        assert_eq!(updates.register(path.clone()).unwrap().id, "old");
        assert!(updates.remove_project("old"));
        assert!(updates.remove_project("old"));
        assert!(updates.register(path).is_err());
        drop(updates);
        task.await.unwrap().unwrap();
        let saved: State = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        assert!(saved.projects.is_empty());
    }

    #[tokio::test]
    async fn invalid_files_are_left_intact() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        fs::write(&path, "broken").unwrap();
        let (updates, task) = start(Storage::Directory(dir.path().into())).await;
        assert!(updates.snapshots.borrow().is_none());
        assert!(!updates.remove_project("missing"));
        assert!(updates.rename_project("missing", "new").is_none());
        drop(updates);
        task.await.unwrap().unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), "broken");
    }

    #[tokio::test]
    async fn a_failed_write_keeps_the_lease_and_retries_the_latest_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        let (mut updates, task) = start(Storage::Directory(dir.path().into())).await;
        fs::create_dir(&path).unwrap();
        updates.remember(Drafts::default());
        updates.failure.changed().await.unwrap();
        assert!(*updates.failure.borrow_and_update());
        fs::remove_dir(&path).unwrap();
        assert!(Store::open(dir.path().into()).is_err());
        updates.remember(Drafts {
            selected: Some(0),
            appearance: Appearance::default(),
            items: vec![Draft {
                text: "latest".into(),
                model: "local".into(),
                title: None,
                effort: None,
                project: None,
                pinned: false,
            }],
        });
        updates.failure.changed().await.unwrap();
        assert!(!*updates.failure.borrow_and_update());
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, drafts) = Store::open(dir.path().into()).unwrap();
        assert_eq!(drafts.items[0].text, "latest");
    }

    #[tokio::test]
    async fn closing_with_a_failed_write_explains_that_changes_were_not_saved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        let (mut updates, task) = start(Storage::Directory(dir.path().into())).await;
        fs::create_dir(&path).unwrap();
        updates.remember(Drafts::default());
        updates.failure.changed().await.unwrap();
        assert!(*updates.failure.borrow_and_update());
        drop(updates);
        let error = task.await.unwrap().unwrap_err();
        let cause = error
            .get_ref()
            .unwrap()
            .downcast_ref::<UnsavedDrafts>()
            .unwrap();
        assert_eq!(error.kind(), cause.0.kind());
        assert!(
            error
                .to_string()
                .contains("draft changes could not be saved")
        );
        assert!(!error.to_string().contains(dir.path().to_str().unwrap()));
    }

    #[test]
    #[cfg(windows)]
    fn deletion_survives_a_brief_reader_lock_without_another_edit() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        fs::write(
            &path,
            r#"{"items":[{"text":"delete me","model":"one"}],"selected":0}"#,
        )
        .unwrap();
        let (store, state) = Store::open(dir.path().into()).unwrap();
        assert_eq!(state.items.len(), 1);
        // FILE_SHARE_READ allows reading but temporarily denies replacement.
        let reader = File::options()
            .read(true)
            .share_mode(1)
            .open(&path)
            .unwrap();
        let release = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(60));
            drop(reader);
        });
        let saved = store.save(&State::default());
        release.join().unwrap();
        saved.unwrap();
        drop(store);
        assert!(Store::open(dir.path().into()).unwrap().1.items.is_empty());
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
        assert!(!drafts.appearance.light);
        assert!(!drafts.appearance.hide_projects);
        assert!(!drafts.appearance.hide_pinned);
        assert!(!drafts.items[0].pinned);
        drafts.items[0].title = Some("A new name".into());
        store.save(&drafts).unwrap();
        drop(store);
        let (_, updated) = Store::open(dir.path().into()).unwrap();
        assert_eq!(updated.items[0].title.as_deref(), Some("A new name"));
        assert_eq!(updated.items[0].text, "original");
    }
}
