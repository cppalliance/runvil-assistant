// Scope: Native Tauri window fullscreen state, F11 shortcut handling, and nonblocking failure notice.
// Excludes: Title bar maximize/restore controls (titlebar.ts) and webview zoom scaling (window-zoom.ts).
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
export function windowFullscreen(notice: HTMLElement): WindowFullscreen {
  const native = isTauri();
  const home = notice.parentElement;
  let active: boolean | null = null;
  let running = false;
  let changed = () => {};

  function report() {
    const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
    if (dialog && notice.parentElement !== dialog) {
      dialog.append(notice);
      dialog.addEventListener("close", () => {
        if (notice.parentElement === dialog) home?.append(notice);
      }, { once: true });
    } else if (!dialog && notice.parentElement !== home) {
      home?.append(notice);
    }
    notice.hidden = false;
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
        notice.hidden = true;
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
