import type { Snapshot } from "./file-snapshot";
import { fileTabMenu } from "./file-tab-menu";
export type FileTab = { kind: "project"; project: string; path: string }
  | { kind: "snapshot"; file: Snapshot; owner: HTMLButtonElement };
const same = (a: FileTab, b: FileTab) => a.kind === "project" ? b.kind === "project" && a.project === b.project && a.path === b.path
  : b.kind === "snapshot" && a.file === b.file;
const title = (tab: FileTab) => tab.kind === "project" ? tab.path.slice(tab.path.lastIndexOf("/") + 1) : tab.file.name;

// One window's identities; project bytes belong only to the active renderer.
export function fileTabs(root: HTMLElement, host: {
  activate: (tab: FileTab) => void; empty: () => void; closed: (tab: FileTab) => void;
}): {
  open: (tab: FileTab) => void; close: () => void; clear: () => void;
  retain: (keep: (tab: FileTab) => boolean) => void; current: () => FileTab | undefined;
  // Select the adjacent live tab in visible order; zero or one never reloads.
  selectAdjacent: (direction: "previous" | "next") => void;
} {
  type Entry = { tab: FileTab; row: HTMLElement; button: HTMLButtonElement };
  let entries: Entry[] = [];
  let active: Entry | undefined;
  const menu = fileTabMenu(root);
  function sync() {
    root.hidden = !entries.length;
    for (const entry of entries) {
      entry.button.ariaSelected = String(entry === active);
      entry.button.tabIndex = entry === active ? 0 : -1;
    }
  }
  function activate(entry: Entry) {
    menu.dismiss();
    active = entry; sync(); host.activate(entry.tab);
    entry.button.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function remove(candidates: Entry[], remember: boolean) {
    const removed = entries.filter(entry => candidates.includes(entry));
    if (!removed.length) return;
    menu.dismiss();
    const focused = removed.some(entry => entry.row.contains(document.activeElement));
    const index = active ? entries.indexOf(active) : 0;
    const original = entries;
    entries = entries.filter(entry => !removed.includes(entry));
    // Record in visible left-to-right order. Existing Reopen reverses that
    // order, starting with the rightmost closed tab, one explicit action at a time.
    for (const entry of removed) {
      entry.row.remove();
      if (remember) host.closed(entry.tab);
    }
    if (active && removed.includes(active)) {
      active = undefined;
      const next = original.slice(index + 1).find(entry => entries.includes(entry))
        ?? original.slice(0, index).reverse().find(entry => entries.includes(entry));
      if (next) activate(next); else { sync(); host.empty(); }
    } else sync();
    if (focused) active?.button.focus();
  }
  return {
    current: () => active?.tab,
    selectAdjacent(direction) {
      if (!active || entries.length < 2) return;
      const index = entries.indexOf(active), step = direction === "next" ? 1 : -1;
      const next = entries[(index + step + entries.length) % entries.length];
      if (next) activate(next);
    },
    open(tab) {
      const existing = entries.find(entry => same(entry.tab, tab));
      if (existing) { existing.tab = tab; activate(existing); return; }
      const row = document.createElement("div"); row.role = "presentation";
      const button = document.createElement("button");
      button.type = "button"; button.role = "tab"; button.textContent = title(tab);
      button.title = tab.kind === "project" ? tab.path : tab.file.name;
      const close = document.createElement("button");
      close.type = "button"; close.className = "close-file-tab"; close.textContent = "×";
      close.ariaLabel = "Close " + title(tab);
      const entry = { tab, row, button };
      button.onclick = () => { activate(entry); };
      close.onclick = () => { if (entries.includes(entry)) remove([entry], true); };
      const showMenu = (event: MouseEvent | KeyboardEvent) => {
        const index = entries.indexOf(entry);
        menu.show(event, button, {
          valid: () => entries.includes(entry) && root.contains(row) && button.checkVisibility(),
          others: entries.length > 1, right: index >= 0 && index < entries.length - 1,
          close(which) {
            const index = entries.indexOf(entry);
            remove(entries.filter((candidate, position) => which === "one" ? candidate === entry
              : which === "others" ? candidate !== entry : position > index), true);
          },
        });
      };
      row.oncontextmenu = showMenu;
      button.onkeydown = event => {
        if (!event.defaultPrevented && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey
          && (event.key === "ContextMenu" || event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          if (!event.repeat) showMenu(event);
          return;
        }
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        const index = entries.indexOf(entry);
        const next = event.key === "ArrowRight" ? entries[(index + 1) % entries.length]
          : event.key === "ArrowLeft" ? entries[(index + entries.length - 1) % entries.length]
            : event.key === "Home" ? entries[0] : event.key === "End" ? entries.at(-1) : undefined;
        if (next) { event.preventDefault(); if (!event.repeat) { activate(next); next.button.focus(); } }
        else if (event.key === "Delete") { event.preventDefault(); if (!event.repeat) remove([entry], true); }
      };
      row.append(button, close); root.append(row); entries.push(entry); activate(entry);
    },
    close() { if (active) remove([active], true); else host.empty(); },
    clear() { menu.dismiss(); entries = []; active = undefined; root.replaceChildren(); sync(); },
    retain(keep) {
      remove(entries.filter(entry => !keep(entry.tab)), false);
    },
  };
}
