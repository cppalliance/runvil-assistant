// Scope: Custom Tauri window title bar controls (minimize, maximize/restore, close) and native decoration fallback.
// Excludes: Desktop menu bar (menus.ts), fullscreen state (window-fullscreen.ts), and webview zoom (window-zoom.ts).
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

// Leave the OS title bar intact until the replacement can control this window.
// Desktop commands remain independent of the chat socket.
export function initializeTitlebar(host: HTMLElement): void {
  void titlebar(host).catch(() => {
    // This host keeps the native title bar if the replacement is unavailable.
  });
}

async function titlebar(host: HTMLElement) {
  if (!isTauri()) return;
  const minimize = host.querySelector<HTMLButtonElement>(".minimize");
  const maximize = host.querySelector<HTMLButtonElement>(".maximize");
  const close = host.querySelector<HTMLButtonElement>(".close");
  if (!minimize || !maximize || !close) return;
  const desktop = getCurrentWindow();
  let enabled = true;
  let updating = false;
  let dirty = false;
  let frame: number | undefined;
  const update = async () => {
    updating = true;
    dirty = false;
    try {
      const full = await desktop.isMaximized();
      if (!enabled) return;
      maximize.classList.toggle("restore", full);
      maximize.title = full ? "Restore" : "Maximize";
      maximize.setAttribute("aria-label", maximize.title);
    } finally {
      updating = false;
    }
  };
  const fallback = async () => {
    if (!enabled) return;
    enabled = false;
    dirty = false;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    await desktop.setDecorations(true);
    host.hidden = true;
  };
  const run = (action: () => Promise<void>) => {
    if (!enabled) return;
    void action().catch(fallback).catch(() => {
      close.title = "Use Alt+F4 to close";
    });
  };
  const refresh = async () => {
    await update();
    if (dirty) requestUpdate();
  };
  // Resize bursts share a frame and one native read. Changes during a read
  // request another frame so the last window state is never dropped.
  function requestUpdate(immediate = false) {
    if (!enabled || host.hidden) return;
    dirty = true;
    if (updating) return;
    if (frame !== undefined) {
      if (!immediate) return;
      window.cancelAnimationFrame(frame);
      frame = undefined;
    }
    if (immediate) run(refresh);
    else frame = window.requestAnimationFrame(() => {
      frame = undefined;
      if (!host.hidden) run(refresh);
    });
  }
  await update();
  await desktop.setDecorations(false);
  host.hidden = false;
  minimize.onclick = () => {
    run(() => desktop.minimize());
  };
  maximize.onclick = () => {
    run(async () => {
      await desktop.toggleMaximize();
      requestUpdate(true);
    });
  };
  close.onclick = () => {
    run(() => desktop.close());
  };
  window.addEventListener("resize", () => {
    requestUpdate();
  });
}
