//! Open the local chat window and stop the embedded server on exit.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::error::Error;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use assistant_server::Server;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, async_runtime};
use tokio::sync::oneshot;

const WINDOW_LABEL: &str = "main";

type Failure = Box<dyn Error>;

#[derive(Debug)]
enum Problem {
    Startup(Failure),
    Shutdown(Failure),
}

impl Problem {
    fn message(&self) -> String {
        match self {
            Self::Startup(error) => format!(
                "Could not open Runvil Assistant.\n\n{error}\n\nClose this message and try launching again."
            ),
            Self::Shutdown(error) => {
                format!("Runvil Assistant could not close cleanly.\n\n{error}")
            }
        }
    }
}

fn main() -> ExitCode {
    // Restrict invisible windows to the desktop harness's isolated profiles.
    let hidden_test = std::env::var_os("ASSISTANT_TEST_HIDDEN").is_some_and(|v| v == "1")
        && std::env::var_os("RUNVIL_ASSISTANT_DATA_DIR").is_some()
        && std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some();
    if let Err(error) = launch(hidden_test) {
        eprintln!("{}", error.message());
        if !hidden_test {
            rfd::MessageDialog::new()
                .set_title("Runvil Assistant")
                .set_level(rfd::MessageLevel::Error)
                .set_description(error.message())
                .show();
        }
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

// An explicit location requests a separate profile. A bad override
// must never silently redirect reads or writes to the user's real drafts.
fn draft_directory(
    requested: Option<PathBuf>,
    default: impl FnOnce() -> Option<PathBuf>,
) -> Option<PathBuf> {
    match requested {
        Some(dir) => dir.is_absolute().then_some(dir),
        None => default(),
    }
}

fn launch(hidden_test: bool) -> Result<(), Problem> {
    let app = tauri::Builder::default()
        .build(tauri::generate_context!())
        .map_err(|e| Problem::Startup(e.into()))?;
    let path = draft_directory(
        std::env::var_os("RUNVIL_ASSISTANT_DATA_DIR").map(PathBuf::from),
        || app.path().app_local_data_dir().ok(),
    );
    let path = path.ok_or_else(|| {
        Problem::Startup(
            std::io::Error::other("Application storage path is unavailable or invalid.").into(),
        )
    })?;
    let server =
        async_runtime::block_on(Server::open(&path)).map_err(|e| Problem::Startup(e.into()))?;
    let server = if hidden_test {
        server
    } else {
        server.with_project_picker(|| {
            rfd::FileDialog::new()
                .set_title("Add new project")
                .pick_folder()
        })
    };
    let url = tauri::Url::parse(&server.origin()).map_err(|e| Problem::Startup(e.into()))?;
    #[cfg(windows)]
    app.add_capability(
        tauri::ipc::CapabilityBuilder::new("assistant-titlebar")
            .local(false)
            .remote(url.to_string())
            .window(WINDOW_LABEL)
            .permission("core:webview:allow-set-webview-zoom")
            .permission("core:window:allow-is-fullscreen")
            .permission("core:window:allow-set-fullscreen")
            .permission("core:window:allow-is-maximized")
            .permission("core:window:allow-toggle-maximize")
            .permission("core:window:allow-minimize")
            .permission("core:window:allow-close")
            .permission("core:window:allow-set-decorations")
            .permission("core:window:allow-start-dragging")
            .permission("core:window:allow-internal-toggle-maximize"),
    )
    .map_err(|e| Problem::Startup(e.into()))?;
    let bootstrap = format!(
        "if (location.origin === '{}') Object.defineProperty(window, 'assistantToken', {{ value: '{}' }});",
        server.origin(),
        server.window_token()
    );
    let (stop, stopped) = oneshot::channel();
    let serving = async_runtime::spawn(server.serve(async move {
        let _ = stopped.await;
    }));

    let window = WebviewWindowBuilder::new(&app, WINDOW_LABEL, WebviewUrl::External(url.clone()))
        .title("Runvil Assistant")
        // Let HTML receive the user's File objects instead of native paths.
        .disable_drag_drop_handler()
        .initialization_script(bootstrap)
        .inner_size(1160.0, 800.0)
        .min_inner_size(380.0, 360.0)
        .on_navigation(move |target| target.origin() == url.origin())
        .visible(!hidden_test)
        .focused(!hidden_test)
        .focusable(!hidden_test)
        .skip_taskbar(hidden_test)
        .build();

    if window.is_ok() {
        app.run_return(|_, _| {});
    }
    let _ = stop.send(());
    let cleanup = async_runtime::block_on(async {
        let server = tokio::time::timeout(Duration::from_secs(3), serving).await?;
        server??;
        Ok::<_, Failure>(())
    });
    outcome(window.map(|_| ()).map_err(Into::into), cleanup)
}

fn outcome(window: Result<(), Failure>, cleanup: Result<(), Failure>) -> Result<(), Problem> {
    window.map_err(Problem::Startup)?;
    cleanup.map_err(Problem::Shutdown)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_absent_override_can_select_the_default_profile() {
        let normal = std::env::current_dir().unwrap().join("normal");
        let isolated = normal.with_file_name("isolated");
        let unexpected = || panic!("unexpected default profile access");
        assert_eq!(draft_directory(None, || Some(normal.clone())), Some(normal));
        assert_eq!(draft_directory(None, || None), None);
        assert_eq!(
            draft_directory(Some(isolated.clone()), unexpected),
            Some(isolated)
        );
        for path in ["", "relative", "./drafts", "../state"] {
            assert_eq!(draft_directory(Some(path.into()), unexpected), None);
        }
    }

    #[test]
    fn report_the_failure_the_user_encountered() {
        let failed = outcome(Err("window".into()), Err("cleanup".into())).unwrap_err();
        assert!(failed.message().contains("window"));
        assert!(!failed.message().contains("cleanup"));
        let late = outcome(Ok(()), Err("timed out".into())).unwrap_err();
        assert!(late.message().contains("could not close"));
        assert!(late.message().contains("timed out"));
        assert!(!late.message().contains("Could not open"));
    }
}
