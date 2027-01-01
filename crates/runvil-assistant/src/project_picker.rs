//! Choose a project directory on the client device via a native folder dialog.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

pub(crate) struct PickGate {
    busy: Arc<AtomicBool>,
    hidden_test: bool,
}

struct Permit(Arc<AtomicBool>);

impl PickGate {
    pub(crate) fn new(hidden_test: bool) -> Self {
        Self {
            busy: Arc::new(AtomicBool::new(false)),
            hidden_test,
        }
    }

    fn begin(&self) -> Option<Permit> {
        self.busy
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| Permit(Arc::clone(&self.busy)))
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn pick_with(choose: impl FnOnce() -> Option<PathBuf>) -> Option<String> {
    let path = choose()?;
    let text = path.to_str()?;
    (!text.is_empty()).then(|| text.to_owned())
}

#[tauri::command]
pub(crate) async fn pick_project_folder(
    window: tauri::WebviewWindow,
    gate: tauri::State<'_, PickGate>,
) -> Result<Option<String>, &'static str> {
    if gate.hidden_test {
        return Ok(None);
    }
    let Some(permit) = gate.begin() else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        pick_with(|| {
            rfd::FileDialog::new()
                .set_parent(&window)
                .set_title("Add new project")
                .pick_folder()
        })
    })
    .await
    .map_err(|_| "Folder selection could not be completed.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pick_gate_blocks_overlapping_dialogs_and_releases_on_drop() {
        let gate = PickGate::new(false);
        let permit = gate.begin().unwrap();
        assert!(gate.begin().is_none());
        drop(permit);
        assert!(gate.begin().is_some());
    }

    #[test]
    fn pick_with_converts_valid_utf8_paths_and_handles_cancel() {
        assert_eq!(pick_with(|| None), None);
        assert_eq!(pick_with(|| Some(PathBuf::new())), None);
        assert_eq!(
            pick_with(|| Some(PathBuf::from("project-dir"))),
            Some("project-dir".to_owned())
        );
    }
}
