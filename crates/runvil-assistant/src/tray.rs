//! System tray menu, destroy-to-tray window recreation, explicit quit
//! confirmation, and optional idle auto-exit monitoring.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use assistant_server::ServerHandle;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, Wry, async_runtime};

use crate::instance::IdleExitTracker;

pub(crate) const WINDOW_LABEL: &str = "main";
const TRAY_ID: &str = "assistant-tray";
const MENU_OPEN: &str = "open";
const MENU_STATUS: &str = "status";
const MENU_QUIT: &str = "quit";
const MONITOR_INTERVAL: Duration = Duration::from_secs(1);

/// Immutable launch settings used whenever the main window is created or recreated.
#[derive(Clone)]
pub(crate) struct WindowConfig {
    pub(crate) url: tauri::Url,
    pub(crate) bootstrap: String,
    pub(crate) hidden_test: bool,
}

/// Shared desktop lifecycle state coordinating close-to-tray, focus, and quit.
pub(crate) struct Lifecycle {
    quitting: AtomicBool,
    confirming_quit: AtomicBool,
    hidden_test: bool,
    server_handle: ServerHandle,
    window_config: WindowConfig,
}

impl Lifecycle {
    pub(crate) fn new(
        hidden_test: bool,
        server_handle: ServerHandle,
        window_config: WindowConfig,
    ) -> Self {
        Self {
            quitting: AtomicBool::new(false),
            confirming_quit: AtomicBool::new(false),
            hidden_test,
            server_handle,
            window_config,
        }
    }

    pub(crate) fn should_prevent_exit(&self) -> bool {
        !self.hidden_test && !self.quitting.load(Ordering::Acquire)
    }

    pub(crate) fn window_config(&self) -> &WindowConfig {
        &self.window_config
    }

    pub(crate) fn force_quit(&self, app: &AppHandle) {
        self.quitting.store(true, Ordering::Release);
        app.exit(0);
    }

    pub(crate) fn request_quit(self: &Arc<Self>, app: &AppHandle) {
        if self.quitting.load(Ordering::Acquire) {
            return;
        }
        if self
            .confirming_quit
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let lifecycle = Arc::clone(self);
        let handle = app.clone();
        async_runtime::spawn(async move {
            let active = lifecycle.server_handle.active_turns().await;
            let proceed = if active == 0 || lifecycle.hidden_test {
                true
            } else {
                let description = quit_confirmation_message(active);
                async_runtime::spawn_blocking(move || {
                    matches!(
                        rfd::MessageDialog::new()
                            .set_title("Quit Runvil Assistant")
                            .set_level(rfd::MessageLevel::Warning)
                            .set_buttons(rfd::MessageButtons::YesNo)
                            .set_description(description)
                            .show(),
                        rfd::MessageDialogResult::Yes | rfd::MessageDialogResult::Ok
                    )
                })
                .await
                .unwrap_or(false)
            };
            lifecycle.confirming_quit.store(false, Ordering::Release);
            if proceed {
                lifecycle.force_quit(&handle);
            }
        });
    }
}

/// Focus the existing main window or build a fresh one pointed at the live server.
pub(crate) fn open_or_focus_window(app: &AppHandle, config: &WindowConfig) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let nav_url = config.url.clone();
    WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::External(config.url.clone()))
        .title("Runvil Assistant")
        // Let HTML receive the user's File objects instead of native paths.
        .disable_drag_drop_handler()
        .initialization_script(config.bootstrap.clone())
        .inner_size(1160.0, 800.0)
        .min_inner_size(380.0, 360.0)
        .on_navigation(move |target| target.origin() == nav_url.origin())
        .visible(!config.hidden_test)
        .focused(!config.hidden_test)
        .focusable(!config.hidden_test)
        .skip_taskbar(config.hidden_test)
        .build()?;
    Ok(())
}

/// Schedule window open/focus safely onto the Tauri main thread.
pub(crate) fn schedule_open_or_focus(app: &AppHandle, config: WindowConfig) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let _ = open_or_focus_window(&handle, &config);
    });
}

#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "Tauri command extractors require owned parameter types"
)]
pub(crate) fn quit_assistant(app: AppHandle, lifecycle: tauri::State<'_, Arc<Lifecycle>>) {
    lifecycle.request_quit(&app);
}

pub(crate) struct TrayHandle {
    tray: TrayIcon<Wry>,
    status_item: MenuItem<Wry>,
}

impl TrayHandle {
    fn update_active_turns(&self, active_turns: usize) {
        let _ = self.status_item.set_text(active_turns_label(active_turns));
        let _ = self.tray.set_tooltip(Some(tray_tooltip(active_turns)));
    }
}

/// Install the desktop system tray icon and menu.
pub(crate) fn install_tray(app: &App, lifecycle: &Arc<Lifecycle>) -> tauri::Result<TrayHandle> {
    let open = MenuItem::with_id(app, MENU_OPEN, "Open Runvil Assistant", true, None::<&str>)?;
    let status = MenuItem::with_id(app, MENU_STATUS, active_turns_label(0), false, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "Quit Runvil Assistant", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &status, &separator, &quit])?;

    let menu_lifecycle = Arc::clone(lifecycle);
    let click_config = lifecycle.window_config().clone();
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip(tray_tooltip(0))
        .show_menu_on_left_click(false)
        .on_menu_event(move |app_handle, event| match event.id().as_ref() {
            MENU_OPEN => {
                let _ = open_or_focus_window(app_handle, menu_lifecycle.window_config());
            }
            MENU_QUIT => {
                menu_lifecycle.request_quit(app_handle);
            }
            _ => {}
        })
        .on_tray_icon_event(move |tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => {
                let _ = open_or_focus_window(tray.app_handle(), &click_config);
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    let tray = builder.build(app)?;
    Ok(TrayHandle {
        tray,
        status_item: status,
    })
}

/// Spawn the background loop keeping tray status current and enforcing optional idle auto-exit.
pub(crate) fn spawn_monitor(
    app: AppHandle,
    lifecycle: Arc<Lifecycle>,
    tray: Option<TrayHandle>,
    idle_exit: Option<Duration>,
) -> async_runtime::JoinHandle<()> {
    async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(MONITOR_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut last_turns: Option<usize> = None;
        let mut idle_tracker = idle_exit.map(IdleExitTracker::new);
        loop {
            interval.tick().await;
            let active_turns = lifecycle.server_handle.active_turns().await;
            if last_turns != Some(active_turns) {
                last_turns = Some(active_turns);
                if let Some(tray) = &tray {
                    tray.update_active_turns(active_turns);
                }
            }
            if let Some(tracker) = &mut idle_tracker {
                let open_windows = app.webview_windows().len();
                if tracker.poll(open_windows, active_turns, Instant::now()) {
                    lifecycle.force_quit(&app);
                    break;
                }
            }
        }
    })
}

fn active_turns_label(active_turns: usize) -> String {
    match active_turns {
        0 => "No active turns".to_owned(),
        1 => "1 active turn".to_owned(),
        count => format!("{count} active turns"),
    }
}

fn tray_tooltip(active_turns: usize) -> String {
    match active_turns {
        0 => "Runvil Assistant".to_owned(),
        1 => "Runvil Assistant (1 active turn)".to_owned(),
        count => format!("Runvil Assistant ({count} active turns)"),
    }
}

fn quit_confirmation_message(active_turns: usize) -> String {
    if active_turns == 1 {
        "Runvil Assistant has 1 active turn running. Quit anyway and cancel it?".to_owned()
    } else {
        format!(
            "Runvil Assistant has {active_turns} active turns running. Quit anyway and cancel them?"
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_labels_and_quit_confirmation_handle_zero_one_and_many_turns() {
        assert_eq!(active_turns_label(0), "No active turns");
        assert_eq!(active_turns_label(1), "1 active turn");
        assert_eq!(active_turns_label(3), "3 active turns");

        assert_eq!(tray_tooltip(0), "Runvil Assistant");
        assert_eq!(tray_tooltip(1), "Runvil Assistant (1 active turn)");
        assert_eq!(tray_tooltip(2), "Runvil Assistant (2 active turns)");

        assert!(quit_confirmation_message(1).contains("1 active turn"));
        assert!(quit_confirmation_message(4).contains("4 active turns"));
    }
}
