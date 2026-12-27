import type { Appearance } from "./protocol";

export function windowAppearance(pinned: HTMLElement, projects: HTMLElement, save: () => void): {
  read: (pinnedProjects: string[]) => Appearance;
  restore: (value: Appearance) => void;
  changed: () => void;
  toggleTheme: () => void;
} {
  const root = document.documentElement;
  let edited = false;
  function changed() {
    edited = true;
    save();
  }
  return {
    changed,
    read: pinnedProjects => ({
      pinnedProjects,
      light: root.dataset.theme === "light",
      hidePinned: !!pinned.hidden,
      hideProjects: !!projects.hidden,
    }),
    restore(value) {
      // The menus are usable before the first handshake completes.
      if (edited) return;
      root.dataset.theme = value.light ? "light" : "dark";
      pinned.hidden = value.hidePinned;
      projects.hidden = value.hideProjects;
    },
    toggleTheme() {
      root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
      changed();
    },
  };
}
