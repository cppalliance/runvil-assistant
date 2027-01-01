// Scope: Native Tauri window fullscreen state, F11 shortcut handling, and nonblocking failure notice.
// Excludes: Title bar maximize/restore controls (titlebar.ts) and webview zoom scaling (window-zoom.ts).
import type { ToastHandle, Toasts } from "./toasts";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type WindowFullscreen = {
  readonly active: boolean | null;
  readonly available: boolean;
  toggle: () => void;
  handleKey: (event: KeyboardEvent) => boolean;
  onChange: (changed: () => void) => void;
};

// Query the native window before every toggle. Tauri preserves its placement;
// this owner keeps no independent window geometry or persisted preference.
export function windowFullscreen(toasts: Toasts): WindowFullscreen {
  const native = isTauri();
  let notice: ToastHandle | undefined;
  let active: boolean | null = null;
  let running = false;
  let changed = () => {};

  function report() {
    notice?.dismiss();
    notice = toasts.show({ message: "Couldn’t update full screen. Press F11 to try again.", tone: "error", duration: 0 });
  }

  async function update(toggle: boolean) {
    if (!native || running) return;
    running = true;
    changed();
    try {
      const desktop = getCurrentWindow();
      active = await desktop.isFullscreen();
      if (toggle) {
        await desktop.setFullscreen(!active);
        active = await desktop.isFullscreen();
        notice?.dismiss();
        notice = undefined;
      }
    } catch {
      active = null;
      if (toggle) report();
    } finally {
      running = false;
      changed();
    }
  }

  const fullscreen: WindowFullscreen = {
    get active() {
      return active;
    },
    get available() {
      return native && !running;
    },
    toggle() {
      void update(true);
    },
    onChange(callback) {
      changed = callback;
    },
    handleKey(event) {
      if (
        event.defaultPrevented
        || event.isComposing
        || event.key !== "F11"
        || event.ctrlKey
        || event.metaKey
        || event.altKey
        || event.shiftKey
        || event.getModifierState("AltGraph")
      ) {
        return false;
      }
      event.preventDefault();
      if (!event.repeat) fullscreen.toggle();
      return true;
    },
  };
  window.addEventListener("resize", () => {
    void update(false);
  });
  void update(false);
  return fullscreen;
}
