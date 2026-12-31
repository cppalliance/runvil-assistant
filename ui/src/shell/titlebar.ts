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
  const update = async () => {
    const full = await desktop.isMaximized();
    maximize.classList.toggle("restore", full);
    maximize.title = full ? "Restore" : "Maximize";
    maximize.setAttribute("aria-label", maximize.title);
  };
  const fallback = async () => {
    await desktop.setDecorations(true);
    host.hidden = true;
  };
  const run = (action: () => Promise<void>) => {
    void action().catch(fallback).catch(() => {
      close.title = "Use Alt+F4 to close";
    });
  };
  minimize.onclick = () => {
    run(() => desktop.minimize());
  };
  maximize.onclick = () => {
    run(async () => {
      await desktop.toggleMaximize();
      await update();
    });
  };
  close.onclick = () => {
    run(() => desktop.close());
  };
  await update();
  await desktop.setDecorations(false);
  host.hidden = false;
  window.addEventListener("resize", () => {
    if (!host.hidden) run(update);
  });
}
