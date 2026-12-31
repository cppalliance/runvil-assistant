//! Save an explicitly captured text copy to a destination chosen in a native dialog.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use runvil_host::vfs::{Origin, RealBackend, VfsRef};
use serde::Serialize;

#[derive(Default)]
pub(crate) struct SaveGate(Arc<AtomicBool>);

struct Permit(Arc<AtomicBool>);

impl SaveGate {
    fn begin(&self) -> Option<Permit> {
        self.0
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| Permit(Arc::clone(&self.0)))
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum SaveResult {
    Saved,
    NoSelection,
    WriteFailed,
    Busy,
}

// Labels from code and tool snapshots are not paths. Keep a usable basename
// or supply a neutral one; never reject otherwise valid text because of its label.
fn suggested_name(value: &str) -> &str {
    let name = value.trim().trim_end_matches('.');
    let stem = name.split('.').next().unwrap_or_default();
    let reserved = matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON" | "PRN" | "AUX" | "NUL"
    ) || (stem.len() == 4
        && stem.as_bytes().get(..3).is_some_and(|prefix| {
            prefix.eq_ignore_ascii_case(b"COM") || prefix.eq_ignore_ascii_case(b"LPT")
        })
        && matches!(stem.as_bytes()[3], b'1'..=b'9'));
    if name.is_empty()
        || name.len() > 200
        || reserved
        || name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
    {
        "snapshot.txt"
    } else {
        name
    }
}

fn write_selected(path: &Path, text: &str) -> SaveResult {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str()))
    else {
        return SaveResult::WriteFailed;
    };
    if !path.is_absolute() {
        return SaveResult::WriteFailed;
    }
    // Runvil owns containment, synced staging, publication and cleanup.
    // This writes the chosen pathname, not a previously observed file version.
    let result = RealBackend::rooted(parent)
        .and_then(|backend| VfsRef::new(backend).acquire(Origin::new("SaveTextCopy")))
        .and_then(|access| access.write(&format!("/{name}"), text.as_bytes()));
    match result {
        Ok(()) => SaveResult::Saved,
        Err(_) => SaveResult::WriteFailed,
    }
}

fn save_with(text: &str, name: &str, choose: impl FnOnce(&str) -> Option<PathBuf>) -> SaveResult {
    let Some(path) = choose(suggested_name(name)) else {
        // rfd does not distinguish cancellation from failure to open the dialog.
        return SaveResult::NoSelection;
    };
    write_selected(&path, text)
}

#[tauri::command]
pub(crate) async fn save_text_copy(
    window: tauri::WebviewWindow,
    gate: tauri::State<'_, SaveGate>,
    text: String,
    suggested_name: String,
) -> Result<SaveResult, &'static str> {
    let Some(permit) = gate.begin() else {
        return Ok(SaveResult::Busy);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        save_with(&text, &suggested_name, |name| {
            rfd::FileDialog::new()
                .set_parent(&window)
                .set_title("Save a text copy")
                .set_file_name(name)
                .save_file()
        })
    })
    .await
    .map_err(|_| "Saving could not be confirmed.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_only_suggest_basenames_without_rejecting_content() {
        for value in [
            "",
            "..",
            "../private.md",
            "Code (/project/a.rs)",
            "C:\\secret",
            "NUL.txt",
            "com1",
            "A\nB",
        ] {
            assert_eq!(suggested_name(value), "snapshot.txt");
        }
        assert_eq!(suggested_name(" notes 雪.md "), "notes 雪.md");
        assert_eq!(suggested_name("😀"), "😀");
        assert_eq!(suggested_name("éé"), "éé");
        assert_eq!(suggested_name("code..."), "code");
        assert_eq!(suggested_name(&"x".repeat(201)), "snapshot.txt");
    }

    #[test]
    fn no_selection_never_writes_and_a_retry_uses_the_new_selected_path() {
        let dir = tempfile::tempdir().unwrap();
        let destination = dir.path().join("雪 copy.md");
        let text = "# 雪\r\n\tspaces  \n";
        assert_eq!(
            save_with(text, "../label", |name| {
                assert_eq!(name, "snapshot.txt");
                None
            }),
            SaveResult::NoSelection
        );
        assert!(!destination.exists());
        assert_eq!(
            save_with(text, "conversation.md", |_| Some(destination.clone())),
            SaveResult::Saved
        );
        assert_eq!(std::fs::read(&destination).unwrap(), text.as_bytes());
        assert_eq!(
            save_with("", "empty.txt", |_| Some(destination.clone())),
            SaveResult::Saved
        );
        assert_eq!(std::fs::read(&destination).unwrap(), b"");
    }

    #[test]
    fn selected_destination_failure_preserves_existing_content_and_can_retry() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("destination");
        std::fs::create_dir(&path).unwrap();
        let existing = path.join("keep.txt");
        std::fs::write(&existing, "keep").unwrap();
        assert_eq!(write_selected(&path, "new"), SaveResult::WriteFailed);
        assert_eq!(std::fs::read_to_string(&existing).unwrap(), "keep");
        assert_eq!(
            write_selected(&dir.path().join("new.txt"), "new"),
            SaveResult::Saved
        );
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
        assert_eq!(
            write_selected(Path::new("relative.txt"), "never"),
            SaveResult::WriteFailed
        );
    }

    #[test]
    fn native_gate_rejects_overlapping_requests_and_releases_on_drop() {
        let gate = SaveGate::default();
        let permit = gate.begin().unwrap();
        assert!(gate.begin().is_none());
        drop(permit);
        assert!(gate.begin().is_some());
    }

    #[test]
    fn abandoning_started_work_keeps_the_gate_until_the_chooser_and_write_finish() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("copy.txt");
        let selected = path.clone();
        let gate = SaveGate::default();
        let permit = gate.begin().unwrap();
        let (started, entered) = std::sync::mpsc::channel();
        let (release, wait) = std::sync::mpsc::channel();
        let (finished, done) = std::sync::mpsc::channel();
        let work = tauri::async_runtime::spawn_blocking(move || {
            let outcome = save_with("captured", "copy.txt", |_| {
                started.send(()).unwrap();
                wait.recv().unwrap();
                Some(selected)
            });
            drop(permit);
            finished.send(outcome).unwrap();
        });
        entered
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        work.abort();
        drop(work);
        assert!(gate.begin().is_none());
        release.send(()).unwrap();
        assert_eq!(
            done.recv_timeout(std::time::Duration::from_secs(5))
                .unwrap(),
            SaveResult::Saved
        );
        assert_eq!(std::fs::read_to_string(path).unwrap(), "captured");
        assert!(gate.begin().is_some());
    }
}
