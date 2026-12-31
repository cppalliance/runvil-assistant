//! Open the local chat window and stop the embedded server on exit.
//!
//! ## Invariants
//!
//! - **Role:** Desktop Shell - local Tauri window launcher, origin capability
//!   scoping, startup and shutdown error alerts, and client-side
//!   `save_text_copy` export IPC.
//! - **Allowed workspace dependencies:** `assistant-server` exclusively among
//!   workspace crates; sole workspace owner of `tauri`,
//!   `tauri-plugin-opener`, `tauri-build`, and `rfd`.
//! - **Core guarantees:** Starts `assistant-server` first, opens the webview
//!   only after the loopback listener is ready, and restricts navigation and
//!   capabilities (`WINDOW_CAPABILITY`, `TITLEBAR_CAPABILITY`) to that exact
//!   origin. Keeps native dialogs strictly on client-device actions
//!   (`text_export` and startup/shutdown alerts) so host services stay
//!   headless, rejects invalid profile overrides, and isolates
//!   `ASSISTANT_TEST_HIDDEN` sessions.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod text_export;

use std::collections::BTreeMap;
use std::error::Error;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

use assistant_server::Server;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, async_runtime};
use tokio::sync::oneshot;

const WINDOW_LABEL: &str = "main";
const WINDOW_CAPABILITY: &str = "assistant-window";
const WINDOW_PERMISSIONS: &[&str] = &[
    "core:webview:allow-set-webview-zoom",
    "core:window:allow-is-fullscreen",
    "core:window:allow-set-fullscreen",
    "core:window:allow-request-user-attention",
    "allow-save-text-copy",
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
    let flag = std::env::var_os("ASSISTANT_TEST_HIDDEN");
    let data_dir = std::env::var_os("RUNVIL_ASSISTANT_DATA_DIR").map(PathBuf::from);
    let webview_dir = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").map(PathBuf::from);
    let hidden_test =
        hidden_test_enabled(flag.as_deref(), data_dir.as_deref(), webview_dir.as_deref());
    if let Err(error) = launch(hidden_test, data_dir) {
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

fn launch(hidden_test: bool, data_dir: Option<PathBuf>) -> Result<(), Problem> {
    let app = tauri::Builder::default()
        .manage(text_export::SaveGate::default())
        .invoke_handler(tauri::generate_handler![text_export::save_text_copy])
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .build(tauri::generate_context!())
        .map_err(|e| Problem::Startup(e.into()))?;
    let path = draft_directory(data_dir, || app.path().app_local_data_dir().ok());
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
    let remote = url.to_string();
    app.add_capability(capability(WINDOW_CAPABILITY, &remote, WINDOW_PERMISSIONS))
        .map_err(|e| Problem::Startup(e.into()))?;
    app.add_capability(web_link_capability(&remote))
        .map_err(|e| Problem::Startup(e.into()))?;
    #[cfg(windows)]
    app.add_capability(capability(
        TITLEBAR_CAPABILITY,
        &remote,
        TITLEBAR_PERMISSIONS,
    ))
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
                "core:webview:allow-set-webview-zoom",
                "core:window:allow-is-fullscreen",
                "core:window:allow-set-fullscreen",
                "core:window:allow-request-user-attention",
                "allow-save-text-copy",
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
