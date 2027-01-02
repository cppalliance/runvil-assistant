//! Parse live-server discovery files and resolve profile project registrations.

use std::fmt;
use std::fs::{self, File, TryLockError};
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::{Map, Value, json};
use tempfile::NamedTempFile;

const DISCOVERY_FILE: &str = "assistant.json";
const DRAFTS_FILE: &str = "drafts.json";
const DRAFTS_LOCK: &str = "drafts.lock";
const MAX_DISCOVERY_BYTES: u64 = 64 * 1024;
const MAX_DRAFTS_BYTES: usize = 1024 * 1024;

/// Live loopback server discovery metadata stored at `<data_dir>/assistant.json`.
#[derive(Clone, PartialEq, Eq, Deserialize)]
pub(crate) struct AssistantDiscovery {
    pub(crate) port: u16,
    pub(crate) pid: u32,
    #[serde(default)]
    process_start_time: Option<u64>,
    pub(crate) origin: String,
    pub(crate) token: String,
}

impl AssistantDiscovery {
    /// Validate discovery fields against the loopback origin contract.
    #[must_use]
    pub(crate) fn is_valid(&self) -> bool {
        self.port > 0
            && self.pid > 0
            && self.origin == format!("http://127.0.0.1:{}", self.port)
            && !self.token.trim().is_empty()
            && !self.token.chars().any(char::is_control)
    }
}

impl fmt::Debug for AssistantDiscovery {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AssistantDiscovery")
            .field("port", &self.port)
            .field("pid", &self.pid)
            .field("process_start_time", &self.process_start_time)
            .field("origin", &self.origin)
            .field("token", &"[REDACTED]")
            .finish()
    }
}

/// Read and validate `<data_dir>/assistant.json`, returning `None` when
/// missing, unreadable, corrupt, or invalid.
#[must_use]
pub(crate) fn read_discovery(data_dir: &Path) -> Option<AssistantDiscovery> {
    let path = data_dir.join(DISCOVERY_FILE);
    let metadata = fs::metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_DISCOVERY_BYTES {
        return None;
    }
    let raw = fs::read_to_string(&path).ok()?;
    let info = parse_discovery(&raw)?;
    (info.process_start_time? == crate::instance::process_start_time(info.pid)?).then_some(info)
}

/// Parse and validate discovery JSON text.
#[must_use]
pub(crate) fn parse_discovery(raw: &str) -> Option<AssistantDiscovery> {
    let parsed: AssistantDiscovery = serde_json::from_str(raw).ok()?;
    parsed.is_valid().then_some(parsed)
}

/// Validate a `-C` / `--cd` directory before touching profile state or servers.
///
/// # Errors
/// Returns an I/O error if `path` does not exist, is not a directory, lacks a
/// valid UTF-8 directory name, or contains forbidden control/directional characters.
pub(crate) fn validate_project_dir(path: &Path) -> io::Result<PathBuf> {
    let canonical = fs::canonicalize(path)?;
    if !canonical.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "working directory must be an existing directory",
        ));
    }
    let Some(base) = canonical.file_name().and_then(|name| name.to_str()) else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "working directory must have a valid UTF-8 folder name",
        ));
    };
    if canonical.to_str().is_none() || !is_visible_label(base) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "working directory name contains unsupported characters",
        ));
    }
    Ok(canonical)
}

/// Look up an already-registered project ID matching `canonical_dir` in
/// `<data_dir>/drafts.json` (read-only).
#[must_use]
pub(crate) fn find_registered_project_id(data_dir: &Path, canonical_dir: &Path) -> Option<String> {
    let bytes = fs::read(data_dir.join(DRAFTS_FILE)).ok()?;
    if bytes.len() > MAX_DRAFTS_BYTES {
        return None;
    }
    let root: Value = serde_json::from_slice(&bytes).ok()?;
    let projects = root.get("projects")?.as_array()?;
    for entry in projects {
        let id = entry.get("id")?.as_str()?;
        let path_str = entry.get("path")?.as_str()?;
        if Path::new(path_str) == canonical_dir {
            return Some(id.to_owned());
        }
    }
    None
}

/// Ensure `canonical_dir` is registered in `<data_dir>/drafts.json` before
/// opening an in-process server, acquiring `drafts.lock` non-blockingly so a
/// live server is never raced and corrupt files are left untouched.
///
/// # Errors
/// Returns an I/O error if the profile lock is already held (`WouldBlock`),
/// storage cannot be created or updated, or `drafts.json` is corrupt.
pub(crate) fn ensure_project_registered_in_profile(
    data_dir: &Path,
    canonical_dir: &Path,
) -> io::Result<String> {
    fs::create_dir_all(data_dir)?;
    let lease = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(data_dir.join(DRAFTS_LOCK))?;
    match lease.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => {
            return Err(io::Error::new(
                io::ErrorKind::WouldBlock,
                "Application storage is already open.",
            ));
        }
        Err(TryLockError::Error(err)) => return Err(err),
    }

    let drafts_path = data_dir.join(DRAFTS_FILE);
    let mut root: Map<String, Value> = match fs::read(&drafts_path) {
        Ok(bytes) => {
            if bytes.len() > MAX_DRAFTS_BYTES {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Saved drafts are unreadable.",
                ));
            }
            let value: Value = serde_json::from_slice(&bytes).map_err(|_| {
                io::Error::new(io::ErrorKind::InvalidData, "Saved drafts are unreadable.")
            })?;
            value.as_object().cloned().ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidData, "Saved drafts are unreadable.")
            })?
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => default_drafts_object(),
        Err(err) => return Err(err),
    };

    let projects = match root.get_mut("projects") {
        Some(Value::Array(entries)) => entries,
        Some(_) => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Saved drafts are unreadable.",
            ));
        }
        None => {
            root.insert("projects".to_owned(), Value::Array(Vec::new()));
            let Some(Value::Array(entries)) = root.get_mut("projects") else {
                unreachable!("just inserted array");
            };
            entries
        }
    };

    for entry in projects.iter() {
        if entry
            .get("path")
            .and_then(Value::as_str)
            .is_some_and(|p| Path::new(p) == canonical_dir)
            && let Some(id) = entry.get("id").and_then(Value::as_str)
        {
            drop(lease);
            return Ok(id.to_owned());
        }
    }

    let base = canonical_dir
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "working directory must have a valid UTF-8 folder name",
            )
        })?;
    let mut name = base.to_owned();
    let mut number = 1_u32;
    while projects
        .iter()
        .any(|entry| entry.get("name").and_then(Value::as_str) == Some(name.as_str()))
    {
        number += 1;
        name = format!("{base} ({number})");
    }

    let id = uuid::Uuid::new_v4().to_string();
    projects.push(json!({
        "id": id,
        "name": name,
        "path": canonical_dir,
    }));

    let encoded = serde_json::to_vec(&Value::Object(root))?;
    if encoded.len() > MAX_DRAFTS_BYTES {
        return Err(io::Error::other("Draft data exceeds the storage limit."));
    }
    atomic_write_in(data_dir, &drafts_path, &encoded)?;
    drop(lease);
    Ok(id)
}

/// Atomically write bytes to `target` using a synced temporary file in `dir`.
pub(crate) fn atomic_write_in(dir: &Path, target: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = NamedTempFile::new_in(dir)?;
    file.write_all(bytes)?;
    file.flush()?;
    file.as_file().sync_all()?;
    let mut delays = [20_u64, 40, 80, 160].into_iter();
    loop {
        let Err(failure) = file.persist(target) else {
            return Ok(());
        };
        // Retry briefly on Windows sharing/lock violations.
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

fn default_drafts_object() -> Map<String, Value> {
    let Value::Object(map) = json!({
        "items": [],
        "selected": null,
        "appearance": {
            "theme": "dark",
            "sendKey": "enter",
            "taskbarAttention": "all",
            "hidePinned": false,
            "hideProjects": false,
            "pinnedProjects": []
        },
        "projects": []
    }) else {
        unreachable!("literal JSON object");
    };
    map
}

fn is_visible_label(value: &str) -> bool {
    !value.trim().is_empty()
        && !value.chars().any(|c| {
            c.is_control()
                || matches!(
                    c,
                    '\u{061c}'
                        | '\u{200e}'
                        | '\u{200f}'
                        | '\u{2028}'..='\u{202e}'
                        | '\u{2066}'..='\u{2069}'
                )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_discovery_and_redacts_token_in_debug() {
        let raw = r#"{
            "port": 43123,
            "pid": 9876,
            "origin": "http://127.0.0.1:43123",
            "token": "secret-window-token-xyz",
            "extra_future_field": true
        }"#;
        let info = parse_discovery(raw).expect("valid discovery");
        assert_eq!(info.port, 43123);
        assert_eq!(info.pid, 9876);
        assert_eq!(info.origin, "http://127.0.0.1:43123");

        let debug = format!("{info:?}");
        assert!(debug.contains("[REDACTED]"), "{debug}");
        assert!(!debug.contains("secret-window-token-xyz"), "{debug}");
    }

    #[test]
    fn exec_requires_a_verified_process() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(DISCOVERY_FILE);
        let mut record = serde_json::json!({
            "port": 43123, "pid": std::process::id(),
            "origin": "http://127.0.0.1:43123", "token": "fixture"
        });
        fs::write(&path, record.to_string()).unwrap();
        assert!(read_discovery(dir.path()).is_none());
        record["process_start_time"] = 1.into();
        fs::write(&path, record.to_string()).unwrap();
        assert!(read_discovery(dir.path()).is_none());
        record["process_start_time"] = crate::instance::process_start_time(std::process::id())
            .unwrap()
            .into();
        fs::write(&path, record.to_string()).unwrap();
        assert!(read_discovery(dir.path()).is_some());
    }

    #[test]
    fn rejects_missing_corrupt_or_mismatched_discovery_files() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_discovery(dir.path()).is_none());

        for bad in [
            "not json",
            r#"{"port":0,"pid":1,"origin":"http://127.0.0.1:0","token":"tok"}"#,
            r#"{"port":8080,"pid":0,"origin":"http://127.0.0.1:8080","token":"tok"}"#,
            r#"{"port":8080,"pid":1,"origin":"http://127.0.0.1:9999","token":"tok"}"#,
            r#"{"port":8080,"pid":1,"origin":"http://example.com:8080","token":"tok"}"#,
            r#"{"port":8080,"pid":1,"origin":"http://127.0.0.1:8080","token":"   "}"#,
            r#"{"port":8080,"pid":1,"origin":"http://127.0.0.1:8080","token":"bad\ntok"}"#,
        ] {
            fs::write(dir.path().join(DISCOVERY_FILE), bad).unwrap();
            assert!(
                read_discovery(dir.path()).is_none(),
                "expected invalid discovery for {bad}"
            );
        }
    }

    #[test]
    fn registers_project_idempotently_and_preserves_corrupt_drafts() {
        let profile = tempfile::tempdir().unwrap();
        let workspace = tempfile::tempdir().unwrap();
        let project = workspace.path().join("my-repo");
        fs::create_dir(&project).unwrap();
        let canonical = validate_project_dir(&project).unwrap();

        let id1 = ensure_project_registered_in_profile(profile.path(), &canonical).unwrap();
        let id2 = ensure_project_registered_in_profile(profile.path(), &canonical).unwrap();
        assert_eq!(id1, id2);
        assert_eq!(
            find_registered_project_id(profile.path(), &canonical).as_deref(),
            Some(id1.as_str())
        );

        let corrupt_profile = tempfile::tempdir().unwrap();
        fs::write(corrupt_profile.path().join(DRAFTS_FILE), "corrupt").unwrap();
        let err =
            ensure_project_registered_in_profile(corrupt_profile.path(), &canonical).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        assert_eq!(
            fs::read_to_string(corrupt_profile.path().join(DRAFTS_FILE)).unwrap(),
            "corrupt"
        );
    }
}
