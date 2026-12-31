// Scope: Native Tauri webview zoom scale state, Ctrl+plus/minus/0 shortcuts, and retry/reset failure notice.
// Excludes: Window fullscreen (window-fullscreen.ts), title bar chrome (titlebar.ts), and View menu rendering (menus.ts).
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";

export type WindowZoom = {
  readonly percent: number | null;
  readonly canIncrease: boolean;
  readonly canDecrease: boolean;
  step: (direction: -1 | 1) => void;
  reset: () => void;
  handleKey: (event: KeyboardEvent) => boolean;
  onChange: (changed: () => void) => void;
};

// One native operation at a time: rapid shortcuts replace the requested target,
// while the displayed percentage acknowledges only completed native changes.
// Reset on every page load because WebView2 can retain scale across a reload.
export function windowZoom(notice: HTMLElement): WindowZoom {
  const retry = notice.querySelector<HTMLButtonElement>("[data-zoom-retry]");
  const reset = notice.querySelector<HTMLButtonElement>("[data-zoom-reset]");
  if (!retry || !reset) throw new Error("Missing window zoom controls");
  let percent: number | null = null;
  let target = 100;
  let running = false;
  let revision = 0;
  let changed = () => {};

  async function apply() {
    running = true;
    notice.hidden = true;
    for (;;) {
      const attempt = revision;
      const requested = target;
      try {
        await getCurrentWebview().setZoom(requested / 100);
        percent = requested;
      } catch {
        if (attempt === revision) {
          // The last confirmed scale remains useful after a failed change.
          // Retry applies the failed target; Reset explicitly requests 100%.
          notice.hidden = false;
          break;
        }
      }
      changed();
      if (attempt === revision) break;
    }
    running = false;
    changed();
  }

  function request(value: number) {
    target = value;
    revision += 1;
    if (!running) void apply();
    changed();
  }

  const zoom: WindowZoom = {
    get percent() {
      return percent;
    },
    get canIncrease() {
      return percent !== null && (running ? target : percent) < 200;
    },
    get canDecrease() {
      return percent !== null && (running ? target : percent) > 50;
    },
    onChange(callback) {
      changed = callback;
    },
    step(direction) {
      if (percent === null) return;
      const base = running ? target : percent;
      const next = Math.min(200, Math.max(50, base + direction * 10));
      if (next !== base) request(next);
    },
    reset() {
      request(100);
    },
    handleKey(event) {
      if (
        event.defaultPrevented
        || event.isComposing
        || !event.ctrlKey
        || event.metaKey
        || event.altKey
        || event.getModifierState("AltGraph")
      ) {
        return false;
      }
      const increase = event.key === "+" || event.key === "=" || event.code === "NumpadAdd";
      const decrease = event.key === "-" || event.key === "_" || event.code === "NumpadSubtract";
      const resetKey = !event.shiftKey && (event.code === "Digit0" || event.code === "Numpad0");
      if (!increase && !decrease && !resetKey) return false;
      event.preventDefault();
      if (resetKey) zoom.reset();
      else zoom.step(increase ? 1 : -1);
      return true;
    },
  };
  retry.onclick = () => {
    request(target);
  };
  reset.onclick = zoom.reset;
  if (isTauri()) zoom.reset();
  return zoom;
}
