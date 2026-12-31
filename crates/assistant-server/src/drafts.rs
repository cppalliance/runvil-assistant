//! Store unsent drafts, chat presentation settings and chosen folders.
//! Attachment bytes and completed exchanges never enter this file.

mod read_state;
mod writer;

use std::fs::{self, File, TryLockError};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use assistant_protocol::{
    ReadOperation, ReadRevision, ReadSnapshot, ReadStateResult, ReadUnavailable,
};
use assistant_threads::TerminalHeads;
use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;
use tokio::sync::{mpsc, oneshot, watch};

use assistant_protocol::{
    Appearance, ChatSettings, Draft, Drafts, IdleDraft, MAX_IDLE_DRAFTS, MAX_SAVED_QUEUED_MESSAGES,
    MAX_SAVED_QUEUES, Project, SavedQueue,
};

const LIMIT: u64 = 1024 * 1024;

// A draft becomes a thread. The window's recovery key requires a hyphenated
// UUID. Preserve its exact spelling, but compare parsed values for duplicates.
fn draft_id(value: &str) -> Option<uuid::Uuid> {
    if value.len() != 36 {
        return None;
    }
    let id = uuid::Uuid::try_parse(value).ok()?;
    (id.get_variant() == uuid::Variant::RFC4122 && (1..=8).contains(&id.get_version_num()))
        .then_some(id)
}

fn valid_editor_ids(items: &[Draft], settings: &[ChatSettings]) -> bool {
    let mut ids = std::collections::HashSet::new();
    items
        .iter()
        .map(|draft| draft.id.as_str())
        .chain(settings.iter().map(|chat| chat.id.as_str()))
        .all(|id| draft_id(id).is_some_and(|id| ids.insert(id)))
}

fn valid_tool_limits(items: &[Draft]) -> bool {
    items.iter().all(|draft| {
        draft.max_tool_calls.is_none_or(|limit| {
            assistant_input::Question::new(String::new())
                .with_max_tool_calls(limit.get())
                .is_ok()
        })
    })
}

fn valid_chat_instructions(items: &[Draft], settings: &[ChatSettings]) -> bool {
    items
        .iter()
        .map(|draft| draft.chat_instructions.as_deref())
        .chain(
            settings
                .iter()
                .map(|chat| chat.chat_instructions.as_deref()),
        )
        .flatten()
        .all(|text| assistant_input::validate_chat_instructions(text).is_ok())
}

fn valid_idle_drafts(items: &[Draft], idle: &[IdleDraft]) -> bool {
    let mut threads: std::collections::HashSet<_> =
        items.iter().filter_map(|item| draft_id(&item.id)).collect();
    idle.len() <= MAX_IDLE_DRAFTS
        && idle.iter().all(|draft| {
            draft_id(&draft.thread).is_some_and(|id| threads.insert(id))
                && draft_id(&draft.submission).is_some()
                && assistant_input::validate_text(&draft.text).is_ok()
        })
}

fn valid_saved_queues(items: &[Draft], idle: &[IdleDraft], queues: &[SavedQueue]) -> bool {
    let mut threads: std::collections::HashSet<_> =
        items.iter().filter_map(|item| draft_id(&item.id)).collect();
    let mut submissions: std::collections::HashSet<_> = idle
        .iter()
        .filter_map(|draft| Some((draft_id(&draft.thread)?, draft_id(&draft.submission)?)))
        .collect();
    queues.len() <= MAX_SAVED_QUEUES
        && queues.iter().all(|queue| {
            let Some(thread) = draft_id(&queue.thread) else {
                return false;
            };
            threads.insert(thread)
                && queue.rows.len() <= MAX_SAVED_QUEUED_MESSAGES
                && queue.rows.iter().all(|row| {
                    draft_id(&row.message.id).is_some_and(|id| submissions.insert((thread, id)))
                        && assistant_input::validate_text(&row.message.text).is_ok()
                })
        })
}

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

// Only Rust can update the registered paths.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    read_receipts: read_state::Receipts,
    #[serde(skip)]
    editor: Arc<()>,
    // The desktop allows only one unconfirmed deletion. An ordered full
    // snapshot that omits this ID confirms the window has caught up.
    #[serde(skip)]
    removed: Option<String>,
    items: Vec<Draft>,
    #[serde(
        default,
        rename = "chatSettings",
        skip_serializing_if = "Vec::is_empty"
    )]
    chat_settings: Vec<ChatSettings>,
    #[serde(default, rename = "idleDrafts", skip_serializing_if = "Vec::is_empty")]
    idle_drafts: Vec<IdleDraft>,
    #[serde(
        default,
        rename = "queuedDrafts",
        skip_serializing_if = "Vec::is_empty"
    )]
    queued_drafts: Vec<SavedQueue>,
    selected: Option<u32>,
    appearance: Appearance,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    projects: Vec<Folder>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    archived_threads: Vec<String>,
}

impl State {
    fn remove_item(&mut self, id: &str) -> bool {
        let previous = self.chat_settings.len();
        self.chat_settings.retain(|chat| chat.id != id);
        let previous_idle = self.idle_drafts.len();
        self.idle_drafts.retain(|draft| draft.thread != id);
        let previous_queues = self.queued_drafts.len();
        self.queued_drafts.retain(|queue| queue.thread != id);
        let Some(index) = self.items.iter().position(|draft| draft.id == id) else {
            return self.chat_settings.len() != previous
                || self.idle_drafts.len() != previous_idle
                || self.queued_drafts.len() != previous_queues;
        };
        self.items.remove(index);
        self.selected = self
            .selected
            .and_then(|selected| match (selected as usize).cmp(&index) {
                std::cmp::Ordering::Equal => None,
                std::cmp::Ordering::Greater => Some(selected - 1),
                std::cmp::Ordering::Less => Some(selected),
            });
        true
    }
}

pub(super) fn directory(path: &Path) -> io::Result<PathBuf> {
    let path = path.canonicalize()?;
    if !path.is_dir() || path.file_name().is_none() || path.to_str().is_none() {
        return Err(io::Error::other("Select a project directory."));
    }
    Ok(path)
}

fn storage_error(error: &io::Error) -> io::Error {
    io::Error::new(error.kind(), "Application storage is unavailable.")
}

fn invalid_drafts() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "Saved drafts are unreadable. Check the profile folder or start with a fresh profile.",
    )
}

struct Store {
    root: PathBuf,
    _lease: File,
}

impl Store {
    fn open(root: PathBuf) -> io::Result<(Self, State)> {
        fs::create_dir_all(&root).map_err(|error| storage_error(&error))?;
        let lease = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(root.join("drafts.lock"))
            .map_err(|error| storage_error(&error))?;
        match lease.try_lock() {
            Ok(()) => (),
            Err(TryLockError::WouldBlock) => {
                return Err(io::Error::new(
                    io::ErrorKind::WouldBlock,
                    "Application storage is already open.",
                ));
            }
            Err(TryLockError::Error(error)) => return Err(storage_error(&error)),
        }
        let drafts: State = match File::open(root.join("drafts.json")) {
            Ok(file) => {
                let mut bytes = Vec::new();
                file.take(LIMIT + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|error| storage_error(&error))?;
                if bytes.len() as u64 > LIMIT {
                    return Err(invalid_drafts());
                }
                serde_json::from_slice(&bytes).map_err(|_| invalid_drafts())?
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => State::default(),
            Err(error) => return Err(storage_error(&error)),
        };
        if !read_state::valid(&drafts.read_receipts)
            || !valid_editor_ids(&drafts.items, &drafts.chat_settings)
            || !valid_tool_limits(&drafts.items)
            || !valid_chat_instructions(&drafts.items, &drafts.chat_settings)
            || !valid_idle_drafts(&drafts.items, &drafts.idle_drafts)
            || !valid_saved_queues(&drafts.items, &drafts.idle_drafts, &drafts.queued_drafts)
        {
            return Err(invalid_drafts());
        }
        let mut archived = std::collections::HashSet::new();
        if drafts
            .archived_threads
            .iter()
            .any(|thread| !draft_id(thread).is_some_and(|id| archived.insert(id)))
        {
            return Err(invalid_drafts());
        }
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
    commands: mpsc::Sender<writer::Command>,
    pub(super) heads: watch::Receiver<TerminalHeads>,
    pub(super) reads: watch::Receiver<()>,
    editor: Arc<()>,
    snapshots: Arc<watch::Sender<State>>,
    pub(super) failure: watch::Receiver<bool>,
    pub(super) pick: Picker,
}

impl Updates {
    pub(super) fn read_snapshot(&self) -> ReadSnapshot {
        read_state::snapshot(
            &self.heads.borrow(),
            &self.snapshots.borrow().read_receipts,
            !self.commands.is_closed(),
        )
    }

    pub(super) async fn set_read_state(
        &self,
        thread: String,
        expected: ReadRevision,
        operation: ReadOperation,
    ) -> ReadStateResult {
        let (reply, receive) = oneshot::channel();
        if let Err(error) = self.commands.try_send(writer::Command::Set {
            thread,
            expected,
            operation,
            reply,
        }) {
            return ReadStateResult::Unavailable {
                reason: if matches!(error, mpsc::error::TrySendError::Full(_)) {
                    ReadUnavailable::Busy
                } else {
                    ReadUnavailable::Storage
                },
            };
        }
        receive.await.unwrap_or(ReadStateResult::Unavailable {
            reason: ReadUnavailable::Storage,
        })
    }

    pub(super) fn is_editor(&self) -> bool {
        Arc::ptr_eq(&self.snapshots.borrow().editor, &self.editor)
    }

    // A deletion already authorized by the current editor may finish after
    // another window joins. Remove only its exact identity from the new state.
    pub(super) async fn deleted(&self, id: &str) {
        self.snapshots.send_if_modified(|state| {
            state.removed = Some(id.to_owned());
            let before = state.archived_threads.len();
            state.archived_threads.retain(|thread| thread != id);
            state.remove_item(id) || before != state.archived_threads.len()
        });
        let (reply, receive) = oneshot::channel();
        if self
            .commands
            .send(writer::Command::Delete {
                thread: id.to_owned(),
                reply,
            })
            .await
            .is_ok()
        {
            let _ = receive.await;
        }
    }

    pub(super) fn archived_threads(&self) -> Vec<String> {
        self.snapshots.borrow().archived_threads.clone()
    }

    pub(super) fn is_archived(&self, thread: &str) -> bool {
        self.snapshots
            .borrow()
            .archived_threads
            .iter()
            .any(|id| id == thread)
    }

    // Acceptance is in-memory. The existing writer reports save failure;
    // a repeated set deliberately wakes it even when membership is unchanged.
    pub(super) fn set_archived(&self, thread: &str, archived: bool) -> Result<(), &'static str> {
        if draft_id(thread).is_none() {
            return Err("Invalid conversation identity.");
        }
        let mut result = Err("Reconnect this window before changing archived chats.");
        self.snapshots.send_if_modified(|state| {
            if !Arc::ptr_eq(&state.editor, &self.editor) {
                return false;
            }
            if archived && !state.archived_threads.iter().any(|id| id == thread) {
                state.archived_threads.push(thread.to_owned());
                if !metadata_fits(state) {
                    state.archived_threads.pop();
                    result = Err(
                        "Too many saved chat settings. Restore an archived chat and try again.",
                    );
                    return false;
                }
            } else if !archived {
                state.archived_threads.retain(|id| id != thread);
            }
            result = Ok(());
            true
        });
        result
    }

    /// Only the current window can replace the complete editor snapshot.
    /// Changing writers alone must not trigger a disk write.
    pub(super) fn claim_drafts(&mut self) {
        self.editor = Arc::new(());
        self.snapshots.send_if_modified(|state| {
            state.editor = Arc::clone(&self.editor);
            false
        });
    }

    /// Forget only the folder association. A repeated request after a
    /// lost acknowledgement is safe. No filesystem operation on the root.
    pub(super) fn remove_project(&self, id: &str) {
        self.snapshots.send_if_modified(|state| {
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
    }

    pub(super) fn project(&self, id: &str) -> Option<assistant_project::Project> {
        let state = self.snapshots.borrow();
        let folder = state.projects.iter().find(|folder| folder.id == id)?;
        Some(assistant_project::Project::new(folder.path.clone()))
    }

    pub(super) fn initial(&self) -> (Drafts, Vec<Project>) {
        let state = self.snapshots.borrow();
        let drafts = Drafts {
            items: state.items.clone(),
            chat_settings: state.chat_settings.clone(),
            idle_drafts: state.idle_drafts.clone(),
            queued_drafts: state.queued_drafts.clone(),
            selected: state.selected,
            appearance: state.appearance.clone(),
        };
        (drafts, state.projects.iter().map(Folder::summary).collect())
    }

    pub(super) fn remember(&self, drafts: Drafts) {
        if !valid_editor_ids(&drafts.items, &drafts.chat_settings)
            || !valid_tool_limits(&drafts.items)
            || !valid_chat_instructions(&drafts.items, &drafts.chat_settings)
            || !valid_idle_drafts(&drafts.items, &drafts.idle_drafts)
            || !valid_saved_queues(&drafts.items, &drafts.idle_drafts, &drafts.queued_drafts)
        {
            return;
        }
        self.snapshots.send_if_modified(|state| {
            if !Arc::ptr_eq(&state.editor, &self.editor) {
                return false;
            }
            state.items = drafts.items;
            state.idle_drafts = drafts.idle_drafts;
            state.queued_drafts = drafts
                .queued_drafts
                .into_iter()
                .filter(|queue| !queue.rows.is_empty())
                .collect();
            state.chat_settings = drafts
                .chat_settings
                .into_iter()
                .filter(|chat| {
                    chat.title.is_some() || chat.pinned || chat.chat_instructions.is_some()
                })
                .collect();
            state.selected = drafts.selected;
            if let Some(id) = state.removed.take()
                && state.remove_item(&id)
            {
                state.removed = Some(id);
            }
            state.appearance = drafts.appearance;
            if !state.appearance.pinned_projects.is_empty()
                || state.items.iter().any(|draft| draft.project.is_some())
            {
                // A queued draft update can still reference a removed project.
                let mut ids: std::collections::HashSet<_> = state
                    .projects
                    .iter()
                    .map(|project| project.id.as_str())
                    .collect();
                for draft in &mut state.items {
                    draft.project.take_if(|id| !ids.contains(id.as_str()));
                }
                state
                    .appearance
                    .pinned_projects
                    .retain(|id| ids.remove(id.as_str()));
            }
            true
        });
    }

    /// Change only the label. Return the current summary even on a retry.
    /// A rejected name leaves the old label intact.
    pub(super) fn rename_project(&self, id: &str, name: &str) -> Option<Project> {
        let name = name.trim();
        if name.len() > 1024 || !assistant_project::Project::supports_label(name) {
            return None;
        }
        let mut result = None;
        self.snapshots.send_if_modified(|state| {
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
            if !metadata_fits(state) {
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
        self.snapshots.send_if_modified(|state| {
            if let Some(folder) = state.projects.iter().find(|folder| folder.path == path) {
                result = Some(folder.summary());
                return false;
            }
            let Some(base) = path.file_name().and_then(|s| s.to_str()) else {
                return false;
            };
            if !assistant_project::Project::supports_label(base) {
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
            if !metadata_fits(state) {
                state.projects.pop();
                result = None;
                return false;
            }
            true
        });
        result.ok_or_else(|| io::Error::other("Unable to add this project."))
    }
}

// Reserve the draft budget independently of folder and archive metadata.
fn metadata_fits(state: &State) -> bool {
    serde_json::to_vec(&(
        &state.projects,
        &state.archived_threads,
        &state.read_receipts,
    ))
    .is_ok_and(|data| data.len() <= 240 * 1024)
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

pub(super) struct Profile {
    state: State,
    store: Option<Store>,
}

impl Profile {
    pub(super) fn memory() -> Self {
        Self {
            state: State::default(),
            store: None,
        }
    }

    pub(super) async fn open(path: PathBuf) -> io::Result<Self> {
        tokio::task::spawn_blocking(move || Store::open(path))
            .await
            .map_err(|_| io::Error::other("Application storage could not be opened."))?
            .map(|(store, state)| Self {
                state,
                store: Some(store),
            })
    }

    #[cfg(test)]
    pub(super) fn start(self, pick: Picker) -> (Updates, tokio::task::JoinHandle<io::Result<()>>) {
        self.start_with_heads(pick, watch::channel(TerminalHeads::new()).1)
    }

    pub(super) fn start_with_heads(
        self,
        pick: Picker,
        heads: watch::Receiver<TerminalHeads>,
    ) -> (Updates, tokio::task::JoinHandle<io::Result<()>>) {
        let editor = Arc::clone(&self.state.editor);
        let (snapshots, rx) = watch::channel(self.state);
        let snapshots = Arc::new(snapshots);
        let (status, failure) = watch::channel(false);
        let (commands, requests) = mpsc::channel(64);
        let (changed, reads) = watch::channel(());
        let writer = tokio::spawn(writer::run(
            self.store,
            Arc::downgrade(&snapshots),
            rx,
            requests,
            heads.clone(),
            status,
            changed,
        ));
        (
            Updates {
                commands,
                heads,
                reads,
                editor,
                snapshots,
                failure,
                pick,
            },
            writer,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn idle_draft() -> IdleDraft {
        IdleDraft {
            thread: uuid::Uuid::new_v4().to_string(),
            submission: uuid::Uuid::new_v4().to_string(),
            text: "Keep my follow-up".into(),
        }
    }

    #[tokio::test]
    async fn queued_rows_keep_eight_waiting_and_a_sent_reference_without_eviction() {
        use assistant_protocol::{QueuedText, SavedQueuedText};
        let directory = tempfile::tempdir().unwrap();
        let (mut old, writer) = open_started(directory.path()).await;
        let row = || SavedQueuedText {
            message: QueuedText {
                id: uuid::Uuid::new_v4().to_string(),
                text: "Keep exact text\nα".into(),
                plugins: Some(vec!["files".into()]),
            },
            reference: false,
        };
        let mut rows: Vec<_> = (0..9).map(|_| row()).collect();
        rows[0].reference = true;
        let snapshot = Drafts {
            queued_drafts: vec![SavedQueue {
                thread: uuid::Uuid::new_v4().to_string(),
                rows,
            }],
            ..Drafts::default()
        };
        old.remember(snapshot.clone());
        let expected = serde_json::to_value(old.initial().0).unwrap();
        let mut invalid = Vec::new();
        let mut duplicate = snapshot.clone();
        duplicate.queued_drafts[0].rows[1].message.id =
            duplicate.queued_drafts[0].rows[0].message.id.to_uppercase();
        invalid.push(duplicate);
        let mut oversized = snapshot.clone();
        oversized.queued_drafts[0].rows = (0..=MAX_SAVED_QUEUED_MESSAGES).map(|_| row()).collect();
        invalid.push(oversized);
        let mut chats = snapshot.clone();
        chats.queued_drafts = (0..=MAX_SAVED_QUEUES)
            .map(|_| SavedQueue {
                thread: uuid::Uuid::new_v4().to_string(),
                rows: vec![row()],
            })
            .collect();
        invalid.push(chats);
        let mut collision = snapshot.clone();
        collision.idle_drafts.push(IdleDraft {
            thread: snapshot.queued_drafts[0].thread.clone(),
            submission: snapshot.queued_drafts[0].rows[0].message.id.clone(),
            text: "Other text".into(),
        });
        invalid.push(collision);
        for changed in invalid {
            old.remember(changed);
            assert_eq!(serde_json::to_value(old.initial().0).unwrap(), expected);
        }
        let mut current = old.clone();
        current.claim_drafts();
        old.remember(Drafts::default());
        assert_eq!(serde_json::to_value(current.initial().0).unwrap(), expected);
        old.claim_drafts();
        current.remember(Drafts::default());
        assert_eq!(serde_json::to_value(old.initial().0).unwrap(), expected);
        drop(current);
        drop(old);
        writer.await.unwrap().unwrap();
        let (_, state) = Store::open(directory.path().into()).unwrap();
        assert_eq!(
            serde_json::to_value(state.queued_drafts).unwrap(),
            expected["queuedDrafts"]
        );
    }

    #[tokio::test]
    async fn idle_text_rejects_invalid_snapshots_atomically_and_scrubs_only_deleted_chat() {
        let directory = tempfile::tempdir().unwrap();
        let (updates, writer) = open_started(directory.path()).await;
        let first = idle_draft();
        let second = idle_draft();
        let snapshot = Drafts {
            idle_drafts: vec![first.clone(), second.clone()],
            chat_settings: vec![ChatSettings {
                id: first.thread.clone(),
                title: Some("Title".into()),
                chat_instructions: None,
                pinned: true,
            }],
            ..Drafts::default()
        };
        updates.remember(snapshot.clone());
        let expected = serde_json::to_value(updates.initial().0).unwrap();
        let mut invalid = Vec::new();
        let mut duplicate = snapshot.clone();
        duplicate.idle_drafts[1].thread = first.thread.to_uppercase();
        invalid.push(duplicate);
        for (submission, text) in [
            ("invalid".to_owned(), "text".to_owned()),
            (uuid::Uuid::new_v4().to_string(), " \u{85}".into()),
            (
                uuid::Uuid::new_v4().to_string(),
                "x".repeat(assistant_input::MAX_TEXT_BYTES + 1),
            ),
        ] {
            let mut changed = snapshot.clone();
            changed.idle_drafts[0].submission = submission;
            changed.idle_drafts[0].text = text;
            invalid.push(changed);
        }
        let mut too_many = snapshot.clone();
        too_many.idle_drafts = (0..=MAX_IDLE_DRAFTS).map(|_| idle_draft()).collect();
        invalid.push(too_many);
        let mut overlapping = snapshot.clone();
        overlapping.items = serde_json::from_value(
            serde_json::json!([{"id":first.thread,"text":"Unsent","model":"test","pinned":false}]),
        )
        .unwrap();
        invalid.push(overlapping);
        for mut changed in invalid {
            changed.chat_settings.clear();
            updates.remember(changed);
            assert_eq!(serde_json::to_value(updates.initial().0).unwrap(), expected);
        }
        updates.deleted(&first.thread).await;
        updates.remember(snapshot);
        drop(updates);
        writer.await.unwrap().unwrap();
        let (_, state) = Store::open(directory.path().into()).unwrap();
        assert_eq!(state.idle_drafts.len(), 1);
        assert_eq!(state.idle_drafts[0].thread, second.thread);
        assert_eq!(state.idle_drafts[0].text, second.text);
        assert!(state.chat_settings.is_empty());
    }

    #[tokio::test]
    async fn idle_text_retries_failed_save_and_old_editor_cannot_replace_recovery_text() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("drafts.json");
        let (mut old, writer) = open_started(directory.path()).await;
        let mut snapshot = Drafts {
            idle_drafts: vec![idle_draft()],
            ..Drafts::default()
        };
        fs::create_dir(&path).unwrap();
        old.remember(snapshot.clone());
        old.failure.changed().await.unwrap();
        assert!(*old.failure.borrow_and_update());
        let mut current = old.clone();
        current.claim_drafts();
        old.remember(Drafts::default());
        assert_eq!(current.initial().0.idle_drafts[0].text, "Keep my follow-up");
        fs::remove_dir(&path).unwrap();
        snapshot.idle_drafts[0].text = "Latest follow-up".into();
        current.remember(snapshot);
        current.failure.changed().await.unwrap();
        assert!(!*current.failure.borrow_and_update());
        drop(old);
        drop(current);
        writer.await.unwrap().unwrap();
        let (_, state) = Store::open(directory.path().into()).unwrap();
        assert_eq!(state.idle_drafts[0].text, "Latest follow-up");
    }

    #[test]
    fn malformed_idle_text_is_left_intact_on_disk() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("drafts.json");
        let mut state = State {
            idle_drafts: vec![idle_draft()],
            ..State::default()
        };
        state.idle_drafts[0].submission = "invalid".into();
        let bytes = serde_json::to_vec(&state).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(
            Store::open(directory.path().into()).err().unwrap().kind(),
            io::ErrorKind::InvalidData
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }

    #[tokio::test]
    async fn chat_settings_keep_unseen_ids_reject_ambiguous_snapshots_and_scrub_deletions() {
        let directory = tempfile::tempdir().unwrap();
        let (old, writer) = open_started(directory.path()).await;
        let id = "a3d9e227-37a1-4bed-84cf-16f982bce231";
        let settings = ChatSettings {
            id: id.into(),
            title: Some("Build notes".into()),
            chat_instructions: None,
            pinned: true,
        };
        let mut snapshot = Drafts {
            chat_settings: vec![settings.clone()],
            ..Drafts::default()
        };
        old.remember(snapshot.clone());
        old.set_archived(id, true).unwrap();
        let mut current = old.clone();
        current.claim_drafts();
        old.remember(Drafts::default());
        let expected = serde_json::to_value(current.initial().0).unwrap();
        for duplicate in [id.to_owned(), id.to_uppercase(), "invalid".into()] {
            snapshot.chat_settings.push(ChatSettings {
                id: duplicate,
                title: None,
                chat_instructions: None,
                pinned: true,
            });
            current.remember(snapshot.clone());
            assert_eq!(serde_json::to_value(current.initial().0).unwrap(), expected);
            snapshot.chat_settings.pop();
        }
        snapshot.items = serde_json::from_value(serde_json::json!([
            {"id":id,"text":"Unsent","model":"test","pinned":false}
        ]))
        .unwrap();
        current.remember(snapshot.clone());
        assert_eq!(serde_json::to_value(current.initial().0).unwrap(), expected);
        snapshot.items.clear();
        current.remember(snapshot.clone());
        assert!(
            current.is_archived(id),
            "editor snapshots never replace archive membership"
        );
        drop(old);
        drop(current);
        writer.await.unwrap().unwrap();
        let (updates, writer) = open_started(directory.path()).await;
        assert_eq!(serde_json::to_value(updates.initial().0).unwrap(), expected);
        updates.deleted(id).await;
        updates.remember(snapshot);
        assert_eq!(
            updates.initial().0.chat_settings.len(),
            0,
            "late snapshot cannot revive a deleted row"
        );
        drop(updates);
        writer.await.unwrap().unwrap();
        let (_, state) = Store::open(directory.path().into()).unwrap();
        assert_eq!(state.chat_settings.len(), 0);
        assert_eq!(state.archived_threads.len(), 0);
    }

    #[tokio::test]
    async fn failed_chat_settings_save_retries_latest_values_and_omits_defaults() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("drafts.json");
        let (mut updates, writer) = open_started(directory.path()).await;
        let mut snapshot = Drafts {
            chat_settings: vec![ChatSettings {
                id: uuid::Uuid::new_v4().to_string(),
                title: Some("First name".into()),
                chat_instructions: None,
                pinned: true,
            }],
            ..Drafts::default()
        };
        fs::create_dir(&path).unwrap();
        updates.remember(snapshot.clone());
        updates.failure.changed().await.unwrap();
        assert!(*updates.failure.borrow_and_update());
        fs::remove_dir(&path).unwrap();
        snapshot.chat_settings[0].title = Some("Latest name".into());
        snapshot.chat_settings[0].pinned = false;
        snapshot.chat_settings.push(ChatSettings {
            id: uuid::Uuid::new_v4().to_string(),
            title: None,
            chat_instructions: None,
            pinned: false,
        });
        updates.remember(snapshot);
        updates.failure.changed().await.unwrap();
        assert!(!*updates.failure.borrow_and_update());
        drop(updates);
        writer.await.unwrap().unwrap();
        let (_, state) = Store::open(directory.path().into()).unwrap();
        assert_eq!(state.chat_settings.len(), 1);
        assert_eq!(state.chat_settings[0].title.as_deref(), Some("Latest name"));
        assert!(!state.chat_settings[0].pinned);
    }

    #[tokio::test]
    async fn chat_guidance_save_failure_retains_current_choice_and_retries_latest_clear() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("drafts.json");
        let (mut updates, writer) = open_started(directory.path()).await;
        let thread = uuid::Uuid::new_v4().to_string();
        let mut snapshot = Drafts {
            chat_settings: vec![ChatSettings {
                id: thread.clone(),
                title: None,
                pinned: false,
                chat_instructions: Some("  First choice.\n".into()),
            }],
            ..Drafts::default()
        };
        fs::create_dir(&path).unwrap();
        updates.remember(snapshot.clone());
        updates.failure.changed().await.unwrap();
        assert!(*updates.failure.borrow_and_update());
        assert_eq!(
            updates.initial().0.chat_settings[0]
                .chat_instructions
                .as_deref(),
            Some("  First choice.\n")
        );
        snapshot.chat_settings[0].chat_instructions = Some("Replacement".into());
        updates.remember(snapshot.clone());
        assert_eq!(
            updates.initial().0.chat_settings[0]
                .chat_instructions
                .as_deref(),
            Some("Replacement")
        );
        snapshot.chat_settings[0].chat_instructions = None;
        updates.remember(snapshot);
        assert!(updates.initial().0.chat_settings.is_empty());
        fs::remove_dir(&path).unwrap();
        updates.remember(updates.initial().0);
        updates.failure.changed().await.unwrap();
        assert!(!*updates.failure.borrow_and_update());
        drop(updates);
        writer.await.unwrap().unwrap();
        let (_, state) = Store::open(directory.path().into()).unwrap();
        assert!(state.chat_settings.is_empty());
    }

    #[tokio::test]
    async fn invalid_chat_guidance_preserves_saved_state_and_corrupt_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("drafts.json");
        let (updates, writer) = open_started(directory.path()).await;
        let mut snapshot = Drafts {
            chat_settings: vec![ChatSettings {
                id: uuid::Uuid::new_v4().to_string(),
                title: None,
                pinned: false,
                chat_instructions: Some("  Valid guidance.\n".into()),
            }],
            ..Drafts::default()
        };
        updates.remember(snapshot.clone());
        for invalid in [" \n".to_string(), "é".repeat(32 * 1024 + 1)] {
            snapshot.chat_settings[0].chat_instructions = Some(invalid);
            updates.remember(snapshot.clone());
            assert_eq!(
                updates.initial().0.chat_settings[0]
                    .chat_instructions
                    .as_deref(),
                Some("  Valid guidance.\n")
            );
        }
        drop(updates);
        writer.await.unwrap().unwrap();
        let (store, state) = Store::open(directory.path().into()).unwrap();
        assert_eq!(
            state.chat_settings[0].chat_instructions.as_deref(),
            Some("  Valid guidance.\n")
        );
        drop(store);
        let corrupt = serde_json::to_vec(&snapshot).unwrap();
        fs::write(&path, &corrupt).unwrap();
        assert!(Store::open(directory.path().into()).is_err());
        assert_eq!(fs::read(&path).unwrap(), corrupt);
    }

    #[test]
    fn malformed_or_oversized_chat_settings_leave_saved_data_intact() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("drafts.json");
        let (store, mut state) = Store::open(directory.path().into()).unwrap();
        state.chat_settings.push(ChatSettings {
            id: uuid::Uuid::new_v4().to_string(),
            title: Some("Keep".into()),
            chat_instructions: None,
            pinned: true,
        });
        store.save(&state).unwrap();
        let good = fs::read(&path).unwrap();
        state.chat_settings[0].title = Some("x".repeat(usize::try_from(LIMIT).unwrap()));
        assert!(store.save(&state).is_err());
        assert_eq!(fs::read(&path).unwrap(), good);
        drop(store);
        for duplicate in [
            "invalid".to_owned(),
            state.chat_settings[0].id.to_uppercase(),
        ] {
            state.chat_settings[0].title = Some("Keep".into());
            state.chat_settings.push(ChatSettings {
                id: duplicate,
                title: None,
                chat_instructions: None,
                pinned: true,
            });
            let malformed = serde_json::to_vec(&state).unwrap();
            fs::write(&path, &malformed).unwrap();
            assert_eq!(
                Store::open(directory.path().into()).err().unwrap().kind(),
                io::ErrorKind::InvalidData
            );
            assert_eq!(fs::read(&path).unwrap(), malformed);
            state.chat_settings.pop();
        }
    }

    #[tokio::test]
    async fn archive_membership_ignores_snapshots_and_rejects_stale_editors() {
        let directory = tempfile::tempdir().unwrap();
        let (old, writer) = open_started(directory.path()).await;
        let thread = uuid::Uuid::new_v4().to_string();
        old.set_archived(&thread, true).unwrap();
        old.remember(Drafts::default());
        let mut current = old.clone();
        current.claim_drafts();
        assert!(old.set_archived(&thread, false).is_err());
        assert_eq!(current.archived_threads(), std::slice::from_ref(&thread));
        current.set_archived(&thread, true).unwrap();
        drop(old);
        drop(current);
        writer.await.unwrap().unwrap();
        let (store, state) = Store::open(directory.path().into()).unwrap();
        assert_eq!(state.archived_threads, std::slice::from_ref(&thread));
        drop(store);
        let (updates, writer) = open_started(directory.path()).await;
        updates.deleted(&thread).await;
        updates.remember(Drafts::default());
        assert_eq!(updates.archived_threads(), [] as [String; 0]);
        drop(updates);
        writer.await.unwrap().unwrap();
        assert_eq!(
            Store::open(directory.path().into())
                .unwrap()
                .1
                .archived_threads,
            [] as [String; 0]
        );
    }

    #[tokio::test]
    async fn unchanged_archive_request_retries_a_failed_save() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("drafts.json");
        let (mut updates, writer) = open_started(directory.path()).await;
        let thread = uuid::Uuid::new_v4().to_string();
        fs::create_dir(&path).unwrap();
        updates.set_archived(&thread, true).unwrap();
        updates.failure.changed().await.unwrap();
        assert!(*updates.failure.borrow_and_update());
        assert!(
            updates.is_archived(&thread),
            "acceptance is separate from persistence"
        );
        fs::remove_dir(&path).unwrap();
        updates.set_archived(&thread, true).unwrap();
        updates.failure.changed().await.unwrap();
        assert!(!*updates.failure.borrow_and_update());
        drop(updates);
        writer.await.unwrap().unwrap();
        assert_eq!(
            Store::open(directory.path().into())
                .unwrap()
                .1
                .archived_threads,
            [thread]
        );
    }

    #[tokio::test]
    async fn archive_settings_share_the_existing_metadata_budget() {
        let (updates, writer) = Profile::memory().start(Arc::new(|| None));
        updates.snapshots.send_modify(|state| {
            state.archived_threads = (0..7000)
                .map(|_| uuid::Uuid::new_v4().to_string())
                .collect();
        });
        let before = updates.archived_threads();
        assert!(
            updates
                .set_archived(&uuid::Uuid::new_v4().to_string(), true)
                .is_err()
        );
        assert_eq!(updates.archived_threads(), before);
        assert!(updates.register(PathBuf::from("new-project")).is_err());
        updates.set_archived(&before[0], false).unwrap();
        assert!(
            !updates.is_archived(&before[0]),
            "restoring always permits reducing metadata"
        );
        drop(updates);
        writer.await.unwrap().unwrap();
    }

    async fn open_started(path: &Path) -> (Updates, tokio::task::JoinHandle<io::Result<()>>) {
        Profile::open(path.to_owned())
            .await
            .unwrap()
            .start(Arc::new(|| None))
    }

    #[test]
    fn renamed_draft_reopens_with_its_current_settings() {
        let dir = tempfile::tempdir().unwrap();
        let (store, mut state) = Store::open(dir.path().into()).unwrap();
        state.items.push(Draft {
            id: uuid::Uuid::new_v4().to_string(),
            text: "original".into(),
            model: "one".into(),
            title: None,
            effort: None,
            max_tokens: std::num::NonZeroU32::new(1024),
            max_tool_calls: None,
            plugins: None,
            project: None,
            chat_instructions: None,
            pinned: false,
        });
        state.selected = Some(0);
        store.save(&state).unwrap();
        drop(store);
        let (store, mut state) = Store::open(dir.path().into()).unwrap();
        state.items[0].title = Some("A new name".into());
        store.save(&state).unwrap();
        drop(store);
        let (_, updated) = Store::open(dir.path().into()).unwrap();
        assert_eq!(updated.items[0].title.as_deref(), Some("A new name"));
        assert_eq!(updated.items[0].text, "original");
        assert_eq!(updated.items[0].max_tokens, std::num::NonZeroU32::new(1024));
        assert_eq!(updated.appearance.theme, assistant_protocol::Theme::Dark);
        assert_eq!(updated.selected, Some(0));
    }

    #[test]
    fn invalid_saved_draft_identities_are_rejected_without_rewriting() {
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        let known = "ab22c840-7a52-413d-8dd1-93e088b51e5e";
        let item = |id: &str| json!({"id":id,"text":"Keep","model":"test","pinned":false});
        for items in [
            json!([{"text":"Keep","model":"test","pinned":false}]),
            json!([item("invalid")]),
            json!([item(known), item(&known.to_uppercase())]),
        ] {
            let bytes =
                json!({"items":items,"selected":0,"appearance":Appearance::default()}).to_string();
            fs::write(&path, &bytes).unwrap();
            let error = Store::open(dir.path().into()).err().unwrap();
            assert_eq!(error.kind(), io::ErrorKind::InvalidData);
            assert!(!error.to_string().contains(dir.path().to_str().unwrap()));
            assert_eq!(fs::read_to_string(&path).unwrap(), bytes);
        }
        let oversized = vec![b' '; usize::try_from(LIMIT).unwrap() + 1];
        fs::write(&path, &oversized).unwrap();
        let error = Store::open(dir.path().into()).err().unwrap();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert!(!error.to_string().contains(dir.path().to_str().unwrap()));
        assert_eq!(fs::read(&path).unwrap(), oversized);
    }

    #[tokio::test]
    async fn reject_ambiguous_updates_as_a_unit() {
        use serde_json::json;

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        let item = |id: &str| json!({"id":id,"text":"Keep","model":"test","pinned":false});
        let known = "ab22c840-7a52-413d-8dd1-93e088b51e5e";
        let older = "6BA7B810-9DAD-11D1-80B4-00C04FD430C8";
        let initial = json!({"items":[item(known), item(older)],"selected":1,"appearance":Appearance::default()});
        fs::write(&path, initial.to_string()).unwrap();
        let (updates, task) = open_started(dir.path()).await;
        let expected = updates.initial().0;
        let current = || serde_json::to_value(updates.initial().0).unwrap();
        let saved = serde_json::to_value(&expected).unwrap();
        assert_eq!(saved["selected"], 1);
        assert_eq!(current(), saved);
        for invalid in [
            item(known),
            item(&known.to_uppercase()),
            item("unstable"),
            item(&older.replace('-', "")),
            item("6ba7b810-9dad-11d1-00b4-00c04fd430c8"),
            item("6ba7b810-9dad-f1d1-80b4-00c04fd430c8"),
            item(""),
            item(" x"),
            item(&"x".repeat(65)),
        ] {
            let snapshot = json!({"items":[item(known),invalid],"selected":1,"appearance":Appearance::default()});
            updates.remember(serde_json::from_value(snapshot).unwrap());
            assert_eq!(current(), saved);
        }
        updates.remember(expected);
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, reopened) = Store::open(dir.path().into()).unwrap();
        let editor: Drafts =
            serde_json::from_value(serde_json::to_value(reopened).unwrap()).unwrap();
        assert_eq!(serde_json::to_value(editor).unwrap(), saved);
    }

    #[tokio::test]
    async fn close_flushes_latest_draft_and_respects_the_writer_lease() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = open_started(dir.path()).await;
        let locked = Store::open(dir.path().into()).err().unwrap();
        assert_eq!(locked.kind(), io::ErrorKind::WouldBlock);
        assert!(!locked.to_string().contains(dir.path().to_str().unwrap()));
        for text in ["early", "final"] {
            updates.remember(Drafts {
                chat_settings: Vec::new(),
                idle_drafts: Vec::new(),
                queued_drafts: Vec::new(),
                selected: Some(0),
                appearance: Appearance::default(),
                items: vec![Draft {
                    plugins: None,
                    id: uuid::Uuid::new_v4().to_string(),
                    text: text.into(),
                    model: "one".into(),
                    title: None,
                    effort: None,
                    max_tokens: None,
                    max_tool_calls: None,
                    project: None,
                    chat_instructions: None,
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
        let (updates, task) = open_started(dir.path()).await;
        let folder = directory(dir.path()).unwrap();
        let project = updates.register(folder.clone()).unwrap();
        updates.remember(Drafts::default());
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, state) = Store::open(dir.path().into()).unwrap();
        assert_eq!(state.projects[0].id, project.id);
        assert_eq!(state.projects[0].path, folder);
        let mut forged = serde_json::to_value(Drafts::default()).unwrap();
        forged["projects"] = serde_json::json!([]);
        assert!(serde_json::from_value::<Drafts>(forged).is_err());
    }

    #[tokio::test]
    async fn forget_a_project_and_keep_its_drafts_even_if_the_window_disappears() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = open_started(dir.path()).await;
        let root = directory(dir.path()).unwrap();
        let project = updates.register(root).unwrap();
        let drafts = Drafts {
            chat_settings: Vec::new(),
            idle_drafts: Vec::new(),
            queued_drafts: Vec::new(),
            selected: Some(0),
            appearance: Appearance::default(),
            items: vec![Draft {
                plugins: None,
                id: uuid::Uuid::new_v4().to_string(),
                text: "Keep me".into(),
                model: "one".into(),
                project: Some(project.id.clone()),
                chat_instructions: None,
                pinned: true,
                title: None,
                effort: None,
                max_tokens: None,
                max_tool_calls: None,
            }],
        };
        updates.remember(drafts);
        assert!(updates.project(&project.id).is_some());
        updates.remove_project(&project.id);
        updates.remove_project(&project.id);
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
    async fn a_delayed_save_keeps_the_edit_without_restoring_a_removed_project() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = open_started(dir.path()).await;
        let path = dir.path().join("A");
        let old = updates.register(path.clone()).unwrap().id;
        let live = updates.register(dir.path().join("B")).unwrap().id;
        let row = |project: &str| Draft {
            plugins: None,
            id: uuid::Uuid::new_v4().to_string(),
            project: Some(project.to_owned()),
            text: "Original".into(),
            model: "local".into(),
            title: None,
            effort: None,
            max_tokens: None,
            max_tool_calls: None,
            chat_instructions: None,
            pinned: false,
        };
        let mut queued = Drafts {
            chat_settings: Vec::new(),
            idle_drafts: Vec::new(),
            queued_drafts: Vec::new(),
            items: vec![row(&live), row(&old)],
            selected: Some(1),
            appearance: Appearance::default(),
        };
        updates.remember(queued.clone());
        queued.items[1].text = "Edited before removal".into();
        updates.remove_project(&old);
        let check = |items: &[Draft], selected: Option<u32>| {
            assert_eq!(items.len(), 2);
            assert_eq!(selected, Some(1));
            assert_eq!(items[0].project.as_ref(), Some(&live));
            assert_eq!(items[1].id, queued.items[1].id);
            assert_eq!(items[1].text, "Edited before removal");
            assert!(items[1].project.is_none());
        };
        updates.remember(queued.clone());
        let unpinned = updates.initial().0;
        check(&unpinned.items, unpinned.selected);

        // Adding the same directory again grants a new, unrelated handle.
        let new = updates.register(path).unwrap().id;
        assert_ne!(old, new);
        queued.appearance.pinned_projects = vec![new.clone(), old, live.clone(), new.clone()];
        updates.remember(queued.clone());
        let pinned = updates.initial().0;
        check(&pinned.items, pinned.selected);
        assert_eq!(
            pinned.appearance.pinned_projects,
            [new.clone(), live.clone()]
        );
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, reopened) = Store::open(dir.path().into()).unwrap();
        check(&reopened.items, reopened.selected);
        assert_eq!(reopened.appearance.pinned_projects, [new, live]);
    }

    #[tokio::test]
    async fn invalid_tool_limit_preserves_previous_drafts_and_corrupt_file() {
        let directory = tempfile::tempdir().unwrap();
        let (updates, writer) = open_started(directory.path()).await;
        let snapshot: Drafts = serde_json::from_value(serde_json::json!({
            "items":[{"id":uuid::Uuid::new_v4().to_string(),"text":"Keep",
                "model":"local","pinned":false,"maxToolCalls":4}],
            "selected":0,"appearance":Appearance::default()
        }))
        .unwrap();
        updates.remember(snapshot.clone());
        let expected = serde_json::to_value(updates.initial().0).unwrap();
        let mut invalid = snapshot;
        invalid.items[0].max_tool_calls = std::num::NonZeroU32::new(65);
        updates.remember(invalid);
        assert_eq!(serde_json::to_value(updates.initial().0).unwrap(), expected);
        drop(updates);
        writer.await.unwrap().unwrap();

        let path = directory.path().join("drafts.json");
        let mut saved: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(saved["items"][0]["maxToolCalls"], 4);
        saved["items"][0]["maxToolCalls"] = serde_json::json!(65);
        let corrupt = serde_json::to_vec(&saved).unwrap();
        fs::write(&path, &corrupt).unwrap();
        assert!(Store::open(directory.path().into()).is_err());
        assert_eq!(fs::read(path).unwrap(), corrupt);
    }

    #[tokio::test]
    async fn remember_pinned_projects_in_order_even_without_drafts() {
        let dir = tempfile::tempdir().unwrap();
        let (updates, task) = open_started(dir.path()).await;
        let a = updates.register(dir.path().join("A")).unwrap().id;
        let b = updates.register(dir.path().join("B")).unwrap().id;
        let mut drafts = Drafts::default();
        drafts.appearance.pinned_projects = vec![b.clone(), a.clone(), b.clone(), "missing".into()];
        updates.remember(drafts.clone());
        assert_eq!(
            updates.initial().0.appearance.pinned_projects,
            [b.clone(), a.clone()]
        );
        updates.remove_project(&b);
        assert_eq!(
            updates.initial().0.appearance.pinned_projects,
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
        let (updates, task) = open_started(dir.path()).await;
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
        let (updates, task) = open_started(dir.path()).await;
        assert_eq!(updates.register(path.clone()).unwrap().id, "old");
        updates.remove_project("old");
        updates.remove_project("old");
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
        let error = Profile::open(dir.path().into()).await.err().unwrap();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert!(!error.to_string().contains(dir.path().to_str().unwrap()));
        assert!(!error.to_string().contains("broken"));
        assert_eq!(fs::read_to_string(path).unwrap(), "broken");
    }

    #[tokio::test]
    async fn a_failed_write_keeps_the_lease_and_retries_the_latest_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        let (mut updates, task) = open_started(dir.path()).await;
        fs::create_dir(&path).unwrap();
        updates.remember(Drafts {
            appearance: Appearance {
                taskbar_attention: assistant_protocol::TaskbarAttention::Approvals,
                ..Appearance::default()
            },
            ..Drafts::default()
        });
        updates.failure.changed().await.unwrap();
        assert!(*updates.failure.borrow_and_update());
        fs::remove_dir(&path).unwrap();
        assert_eq!(
            Store::open(dir.path().into()).err().unwrap().kind(),
            io::ErrorKind::WouldBlock
        );
        updates.remember(Drafts {
            chat_settings: Vec::new(),
            idle_drafts: Vec::new(),
            queued_drafts: Vec::new(),
            selected: Some(0),
            appearance: Appearance {
                theme: assistant_protocol::Theme::System,
                send_key: assistant_protocol::SendKey::CtrlEnter,
                taskbar_attention: assistant_protocol::TaskbarAttention::Off,
                ..Appearance::default()
            },
            items: vec![Draft {
                plugins: None,
                id: uuid::Uuid::new_v4().to_string(),
                text: "latest".into(),
                model: "local".into(),
                title: None,
                effort: None,
                max_tokens: std::num::NonZeroU32::new(2048),
                max_tool_calls: None,
                project: None,
                chat_instructions: None,
                pinned: false,
            }],
        });
        updates.failure.changed().await.unwrap();
        assert!(!*updates.failure.borrow_and_update());
        drop(updates);
        task.await.unwrap().unwrap();
        let (_, drafts) = Store::open(dir.path().into()).unwrap();
        assert_eq!(drafts.items[0].text, "latest");
        assert_eq!(drafts.items[0].max_tokens, std::num::NonZeroU32::new(2048));
        assert_eq!(drafts.appearance.theme, assistant_protocol::Theme::System);
        assert_eq!(
            drafts.appearance.send_key,
            assistant_protocol::SendKey::CtrlEnter
        );
        assert_eq!(
            drafts.appearance.taskbar_attention,
            assistant_protocol::TaskbarAttention::Off
        );
    }

    #[tokio::test]
    async fn closing_with_a_failed_write_explains_that_changes_were_not_saved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("drafts.json");
        let (mut updates, task) = open_started(dir.path()).await;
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
            serde_json::json!({"items":[{"id":"ab22c840-7a52-413d-8dd1-93e088b51e5e","text":"delete me","model":"one","pinned":false}],"selected":0,"appearance":Appearance::default()}).to_string(),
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
}
