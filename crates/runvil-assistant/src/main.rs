//! Open the local chat window, manage the system tray lifecycle, and coordinate single-instance control.
//!
//! ## Invariants
//!
//! - **Role:** Desktop Shell - local Tauri window and tray launcher,
//!   single-instance discovery (`assistant.json`) and CLI control (`--background`,
//!   `status`, `stop`, idle auto-exit), origin capability scoping, startup and
//!   shutdown error alerts, and client-side IPC (`save_text_copy`,
//!   `pick_project_folder`, `quit_assistant`).
//! - **Allowed workspace dependencies:** `assistant-server` exclusively among
//!   workspace crates; sole workspace owner of `tauri`,
//!   `tauri-plugin-opener`, `tauri-build`, and `rfd`.
//! - **Core guarantees:** Starts `assistant-server` first, records loopback
//!   discovery atomically with PID-guarded cleanup, opens or recreates the
//!   webview only after the loopback listener is ready, and restricts
//!   navigation and capabilities (`WINDOW_CAPABILITY`, `TITLEBAR_CAPABILITY`)
//!   to that exact origin. Destroying the window frees webview processes while keeping
//!   `assistant-server` alive in the tray until explicit quit or idle
//!   auto-exit, keeps native dialogs strictly on client-device actions,
//!   rejects invalid profile overrides, and isolates `ASSISTANT_TEST_HIDDEN`
//!   sessions.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod exec;
mod instance;
mod project_picker;
mod text_export;
mod tray;

use std::collections::BTreeMap;
use std::error::Error;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use assistant_server::Server;
use tauri::{Manager, RunEvent, async_runtime};
use tokio::sync::oneshot;

use crate::instance::{
    CliAction, InstanceFile, InstanceInfo, default_data_dir, parse_cli, probe_live, request_focus,
    resolve_data_dir, run_status, run_stop, usage_text,
};
use crate::tray::{
    Lifecycle, WINDOW_LABEL, WindowConfig, install_tray, open_or_focus_window,
    schedule_open_or_focus, spawn_monitor,
};

const WINDOW_CAPABILITY: &str = "assistant-window";
const WINDOW_PERMISSIONS: &[&str] = &[
    "core:app:allow-version",
    "core:webview:allow-set-webview-zoom",
    "core:window:allow-is-fullscreen",
    "core:window:allow-set-fullscreen",
    "core:window:allow-request-user-attention",
    "allow-save-text-copy",
    "allow-pick-project-folder",
    "allow-quit-assistant",
];
#[cfg(any(windows, test))]
const TITLEBAR_CAPABILITY: &str = "assistant-titlebar";
#[cfg(any(windows, test))]
const TITLEBAR_PERMISSIONS: &[&str] = &[
    "core:window:allow-is-maximized",
    "core:window:allow-toggle-maximize",
    "core:window:allow-minimize",
    "core:window:allow-close",
    "core:window:allow-set-decorations",
    "core:window:allow-start-dragging",
    "core:window:allow-internal-toggle-maximize",
];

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

// Restrict invisible windows to the desktop harness's isolated profiles.
// Keep any present data-dir override eligible so invalid relative overrides
// still suppress modal dialogs before `draft_directory` rejects them.
fn hidden_test_enabled(
    flag: Option<&OsStr>,
    data_dir: Option<&Path>,
    webview_dir: Option<&Path>,
) -> bool {
    flag.is_some_and(|v| v == "1")
        && data_dir.is_some()
        && webview_dir.is_some_and(Path::is_absolute)
}

fn capability(id: &str, origin: &str, permissions: &[&str]) -> tauri::ipc::CapabilityBuilder {
    permissions.iter().fold(
        tauri::ipc::CapabilityBuilder::new(id)
            .local(false)
            .remote(origin.to_owned())
            .window(WINDOW_LABEL),
        |builder, permission| builder.permission(*permission),
    )
}

fn web_link_capability(origin: &str) -> tauri::ipc::CapabilityBuilder {
    capability("assistant-web-links", origin, &[]).permission_scoped(
        "opener:allow-open-url",
        ["http://*", "https://*"]
            .map(|url| BTreeMap::from([("url", url)]))
            .to_vec(),
        Vec::new(),
    )
}

fn main() -> ExitCode {
    if let Some(code) = exec::try_run(std::env::args_os().skip(1)) {
        return code;
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    let idle_env = std::env::var_os("RUNVIL_ASSISTANT_IDLE_EXIT_SECS");
    let action = match parse_cli(&args, idle_env.as_deref()) {
        Ok(action) => action,
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::from(2);
        }
    };

    let data_dir = std::env::var_os("RUNVIL_ASSISTANT_DATA_DIR").map(PathBuf::from);
    match action {
        CliAction::Help => {
            println!("{}", usage_text());
            ExitCode::SUCCESS
        }
        CliAction::Version => {
            println!("rv-assistant {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        CliAction::Status => {
            let Some(path) = resolve_data_dir(data_dir, default_data_dir) else {
                eprintln!("Application storage path is unavailable or invalid.");
                return ExitCode::FAILURE;
            };
            async_runtime::block_on(run_status(&path))
        }
        CliAction::Stop => {
            let Some(path) = resolve_data_dir(data_dir, default_data_dir) else {
                eprintln!("Application storage path is unavailable or invalid.");
                return ExitCode::FAILURE;
            };
            async_runtime::block_on(run_stop(&path))
        }
        CliAction::Launch {
            background,
            idle_exit,
        } => {
            let flag = std::env::var_os("ASSISTANT_TEST_HIDDEN");
            let webview_dir = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").map(PathBuf::from);
            let hidden_test =
                hidden_test_enabled(flag.as_deref(), data_dir.as_deref(), webview_dir.as_deref());

            // Fast-path single-instance coordination before booting Tauri/WebView2.
            if !hidden_test
                && let Some(path) = resolve_data_dir(data_dir.clone(), default_data_dir)
                && let Some((info, _)) = async_runtime::block_on(probe_live(&path))
            {
                if background {
                    return ExitCode::SUCCESS;
                }
                if async_runtime::block_on(request_focus(&info)).is_ok() {
                    return ExitCode::SUCCESS;
                }
            }

            if let Err(error) = launch(hidden_test, background, idle_exit, data_dir) {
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
    }
}

// An explicit location requests a separate profile. A bad override
// must never silently redirect reads or writes to the user's real drafts.
fn draft_directory(
    requested: Option<PathBuf>,
    default: impl FnOnce() -> Option<PathBuf>,
) -> Option<PathBuf> {
    resolve_data_dir(requested, default)
}

fn configure_capabilities(app: &tauri::App, remote: &str) -> Result<(), Problem> {
    app.add_capability(capability(WINDOW_CAPABILITY, remote, WINDOW_PERMISSIONS))
        .map_err(|e| Problem::Startup(e.into()))?;
    app.add_capability(web_link_capability(remote))
        .map_err(|e| Problem::Startup(e.into()))?;
    #[cfg(windows)]
    app.add_capability(capability(
        TITLEBAR_CAPABILITY,
        remote,
        TITLEBAR_PERMISSIONS,
    ))
    .map_err(|e| Problem::Startup(e.into()))?;
    Ok(())
}

fn build_app(hidden_test: bool) -> Result<tauri::App, Problem> {
    tauri::Builder::default()
        .manage(text_export::SaveGate::default())
        .manage(project_picker::PickGate::new(hidden_test))
        .invoke_handler(tauri::generate_handler![
            text_export::save_text_copy,
            project_picker::pick_project_folder,
            tray::quit_assistant,
        ])
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .build(tauri::generate_context!())
        .map_err(|e| Problem::Startup(e.into()))
}

fn launch(
    hidden_test: bool,
    background: bool,
    idle_exit: Option<Duration>,
    data_dir: Option<PathBuf>,
) -> Result<(), Problem> {
    let app = build_app(hidden_test)?;
    let path =
        draft_directory(data_dir, || app.path().app_local_data_dir().ok()).ok_or_else(|| {
            Problem::Startup(
                std::io::Error::other("Application storage path is unavailable or invalid.").into(),
            )
        })?;
    let server =
        async_runtime::block_on(Server::open(&path)).map_err(|e| Problem::Startup(e.into()))?;
    let server_handle = server.handle();
    let origin = server.origin();
    let port = server.port();
    let token = server.window_token();
    let url = tauri::Url::parse(&origin).map_err(|e| Problem::Startup(e.into()))?;
    configure_capabilities(&app, url.as_str())?;
    let bootstrap = format!(
        "if (location.origin === '{origin}') Object.defineProperty(window, 'assistantToken', {{ value: '{token}' }});"
    );
    let window_config = WindowConfig {
        url,
        bootstrap,
        hidden_test,
    };
    let lifecycle = Arc::new(Lifecycle::new(
        hidden_test,
        server_handle,
        window_config.clone(),
    ));
    app.manage(Arc::clone(&lifecycle));

    let focus_handle = app.handle().clone();
    let focus_config = window_config.clone();
    let shutdown_handle = app.handle().clone();
    let shutdown_lifecycle = Arc::clone(&lifecycle);
    let server = server
        .on_focus(move || schedule_open_or_focus(&focus_handle, focus_config.clone()))
        .on_shutdown(move || shutdown_lifecycle.force_quit(&shutdown_handle));
    let instance_file = InstanceFile::write(
        &path,
        &InstanceInfo {
            port,
            pid: std::process::id(),
            process_start_time: instance::process_start_time(std::process::id()),
            origin,
            token,
        },
    )
    .map_err(|e| Problem::Startup(e.into()))?;

    let (stop, stopped) = oneshot::channel();
    let serving = async_runtime::spawn(server.serve(async move {
        let _ = stopped.await;
    }));
    let tray_handle = (!hidden_test)
        .then(|| install_tray(&app, &lifecycle))
        .transpose()
        .map_err(|e| Problem::Startup(e.into()))?;
    let monitor = (tray_handle.is_some() || idle_exit.is_some()).then(|| {
        spawn_monitor(
            app.handle().clone(),
            Arc::clone(&lifecycle),
            tray_handle,
            idle_exit,
        )
    });
    let initial_window = if background && !hidden_test {
        Ok(())
    } else {
        open_or_focus_window(app.handle(), &window_config)
    };
    if initial_window.is_ok() {
        let run_lifecycle = Arc::clone(&lifecycle);
        app.run_return(move |_, event| {
            if let RunEvent::ExitRequested { api, .. } = event
                && run_lifecycle.should_prevent_exit()
            {
                api.prevent_exit();
            }
        });
    }
    if let Some(monitor) = monitor {
        monitor.abort();
    }
    let _ = stop.send(());
    let cleanup = async_runtime::block_on(async {
        let server = tokio::time::timeout(Duration::from_secs(5), serving).await?;
        server??;
        Ok::<_, Failure>(())
    });
    drop(instance_file);
    outcome(initial_window.map_err(Into::into), cleanup)
}

fn outcome(window: Result<(), Failure>, cleanup: Result<(), Failure>) -> Result<(), Problem> {
    window.map_err(Problem::Startup)?;
    cleanup.map_err(Problem::Shutdown)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_links_only_grant_default_browser_urls_to_the_application_window() {
        use tauri::ipc::RuntimeCapability;
        use tauri::utils::acl::Value;
        use tauri::utils::acl::capability::{CapabilityFile, PermissionEntry};

        let origin = "http://127.0.0.1:42/";
        let CapabilityFile::Capability(capability) = web_link_capability(origin).build() else {
            panic!("expected one window capability");
        };
        assert!(!capability.local);
        assert_eq!(capability.remote.unwrap().urls, [origin]);
        assert_eq!(capability.windows, [WINDOW_LABEL]);
        assert_eq!(capability.permissions.len(), 1);
        let PermissionEntry::ExtendedPermission { identifier, scope } = &capability.permissions[0]
        else {
            panic!("URL opening must have an explicit scope");
        };
        assert_eq!(identifier.get(), "opener:allow-open-url");
        assert_eq!(
            scope.allow.as_ref().unwrap(),
            &[
                Value::Map(BTreeMap::from([(
                    "url".into(),
                    Value::String("http://*".into())
                )])),
                Value::Map(BTreeMap::from([(
                    "url".into(),
                    Value::String("https://*".into())
                )])),
            ]
        );
    }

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

    #[test]
    fn hidden_test_requires_flag_data_override_and_absolute_webview_folder() {
        let root = std::env::current_dir().unwrap();
        let data = root.join("state");
        let webview = root.join("browser");
        let enabled = Some(OsStr::new("1"));

        assert!(hidden_test_enabled(enabled, Some(&data), Some(&webview)));
        // Relative data-dir overrides still stay hidden so invalid-profile tests
        // fail cleanly without a modal dialog before `draft_directory` rejects them.
        assert!(hidden_test_enabled(
            enabled,
            Some(Path::new("state")),
            Some(&webview)
        ));

        for flag in [
            None,
            Some(OsStr::new("")),
            Some(OsStr::new("0")),
            Some(OsStr::new("true")),
        ] {
            assert!(!hidden_test_enabled(flag, Some(&data), Some(&webview)));
        }
        assert!(!hidden_test_enabled(enabled, None, Some(&webview)));
        for invalid_webview in [
            None,
            Some(Path::new("")),
            Some(Path::new("browser")),
            Some(Path::new("./browser")),
            Some(Path::new("../browser")),
        ] {
            assert!(!hidden_test_enabled(enabled, Some(&data), invalid_webview));
        }
    }

    #[test]
    fn window_and_titlebar_capabilities_split_cross_platform_and_windows_permissions() {
        use tauri::ipc::RuntimeCapability;
        use tauri::utils::acl::capability::CapabilityFile;

        assert_eq!(WINDOW_CAPABILITY, "assistant-window");
        assert_eq!(TITLEBAR_CAPABILITY, "assistant-titlebar");
        assert_eq!(
            WINDOW_PERMISSIONS,
            [
                "core:app:allow-version",
                "core:webview:allow-set-webview-zoom",
                "core:window:allow-is-fullscreen",
                "core:window:allow-set-fullscreen",
                "core:window:allow-request-user-attention",
                "allow-save-text-copy",
                "allow-pick-project-folder",
                "allow-quit-assistant",
            ]
        );
        assert_eq!(
            TITLEBAR_PERMISSIONS,
            [
                "core:window:allow-is-maximized",
                "core:window:allow-toggle-maximize",
                "core:window:allow-minimize",
                "core:window:allow-close",
                "core:window:allow-set-decorations",
                "core:window:allow-start-dragging",
                "core:window:allow-internal-toggle-maximize",
            ]
        );
        for permission in WINDOW_PERMISSIONS {
            assert!(!TITLEBAR_PERMISSIONS.contains(permission));
        }
        let origin = "http://127.0.0.1:1/";
        let CapabilityFile::Capability(allowed) =
            capability(WINDOW_CAPABILITY, origin, WINDOW_PERMISSIONS).build()
        else {
            panic!("expected one window capability");
        };
        assert!(!allowed.local);
        assert_eq!(allowed.remote.unwrap().urls, [origin]);
        assert_eq!(allowed.windows, [WINDOW_LABEL]);
        let _ = capability(
            TITLEBAR_CAPABILITY,
            "http://127.0.0.1:1/",
            TITLEBAR_PERMISSIONS,
        );
    }
}
