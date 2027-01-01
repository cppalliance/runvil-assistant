// Scope: Client appearance, send-key, and taskbar-attention preference state plus root theme synchronization.
// Excludes: Settings dialog UI (settings.ts), host draft persistence (chats/draft-storage.ts), and native taskbar alerts (window-attention.ts).
import type { Appearance, SendKey, TaskbarAttention, Theme } from "../protocol";

export function windowAppearance(pinned: HTMLElement, projects: HTMLElement, save: () => void): {
  read: (pinnedProjects: string[]) => Appearance;
  restore: (value: Appearance) => void;
  changed: () => void;
  toggleTheme: () => void;
  theme: () => Theme;
  sendKey: () => SendKey;
  taskbarAttention: () => TaskbarAttention;
  setTheme: (value: Theme) => void;
  setSendKey: (value: SendKey) => void;
  setTaskbarAttention: (value: TaskbarAttention) => void;
} {
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: light)");
  let theme: Theme = root.dataset.theme === "light" ? "light" : "dark";
  try {
    const cached = localStorage.getItem("assistant.theme");
    if (cached === "light" || cached === "dark" || cached === "system") theme = cached;
  } catch {
    // A best-effort boot hint; the host preference remains authoritative.
  }
  let sendKey: SendKey = "enter";
  let taskbarAttention: TaskbarAttention = "all";
  let edited = false;
  function applyTheme() {
    root.dataset.theme = theme === "system" ? (system.matches ? "light" : "dark") : theme;
    try {
      localStorage.setItem("assistant.theme", theme);
    } catch {
      // Storage restrictions must not prevent changing this window's appearance.
    }
  }
  applyTheme();
  system.addEventListener("change", applyTheme);
  function changed() {
    edited = true;
    save();
  }
  return {
    changed,
    read: pinnedProjects => ({
      pinnedProjects,
      theme,
      sendKey,
      taskbarAttention,
      hidePinned: !!pinned.hidden,
      hideProjects: !!projects.hidden,
    }),
    restore(value) {
      // The menus are usable before the first handshake completes.
      if (edited) return;
      theme = value.theme;
      sendKey = value.sendKey;
      taskbarAttention = value.taskbarAttention;
      applyTheme();
      pinned.hidden = value.hidePinned;
      projects.hidden = value.hideProjects;
    },
    toggleTheme() {
      theme = root.dataset.theme === "light" ? "dark" : "light";
      applyTheme();
      changed();
    },
    theme: () => theme,
    sendKey: () => sendKey,
    taskbarAttention: () => taskbarAttention,
    setTheme(value) {
      theme = value;
      applyTheme();
      changed();
    },
    setSendKey(value) {
      sendKey = value;
      changed();
    },
    setTaskbarAttention(value) {
      taskbarAttention = value;
      changed();
    },
  };
}
