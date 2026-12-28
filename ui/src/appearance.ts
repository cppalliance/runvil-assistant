import type { Appearance, SendKey, Theme } from "./protocol";

export function windowAppearance(pinned: HTMLElement, projects: HTMLElement, save: () => void): {
  read: (pinnedProjects: string[]) => Appearance;
  restore: (value: Appearance) => void;
  changed: () => void;
  toggleTheme: () => void;
  theme: () => Theme;
  sendKey: () => SendKey;
  setTheme: (value: Theme) => void;
  setSendKey: (value: SendKey) => void;
} {
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: light)");
  let theme: Theme = root.dataset.theme === "light" ? "light" : "dark";
  let sendKey: SendKey = "enter";
  let edited = false;
  function applyTheme() {
    root.dataset.theme = theme === "system" ? (system.matches ? "light" : "dark") : theme;
  }
  system.addEventListener("change", applyTheme);
  function changed() {
    edited = true;
    save();
  }
  return {
    changed,
    read: pinnedProjects => ({
      pinnedProjects,
      light: root.dataset.theme === "light",
      theme, sendKey,
      hidePinned: !!pinned.hidden,
      hideProjects: !!projects.hidden,
    }),
    restore(value) {
      // The menus are usable before the first handshake completes.
      if (edited) return;
      theme = value.theme ?? (value.light ? "light" : "dark");
      sendKey = value.sendKey;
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
    setTheme(value) {
      theme = value;
      applyTheme();
      changed();
    },
    setSendKey(value) {
      sendKey = value;
      changed();
    },
  };
}
