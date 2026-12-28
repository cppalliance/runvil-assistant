import type { Snapshot } from "./file-options";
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
} {
  type Entry = { tab: FileTab; row: HTMLElement; button: HTMLButtonElement };
  let entries: Entry[] = [];
  let active: Entry | undefined;
  function sync() {
    root.hidden = !entries.length;
    for (const entry of entries) {
      entry.button.ariaSelected = String(entry === active);
      entry.button.tabIndex = entry === active ? 0 : -1;
    }
  }
  function activate(entry: Entry) {
    active = entry; sync(); host.activate(entry.tab);
    entry.button.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function remove(entry: Entry, remember: boolean) {
    const index = entries.indexOf(entry);
    if (index < 0) return;
    const focused = entry.row.contains(document.activeElement);
    entries.splice(index, 1); entry.row.remove();
    if (remember) host.closed(entry.tab);
    if (entry === active) {
      active = undefined;
      const next = entries[index] ?? entries[index - 1];
      if (next) activate(next); else { sync(); host.empty(); }
    } else { sync(); if (focused) active?.button.focus(); }
  }
  return {
    current: () => active?.tab,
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
      close.onclick = () => { remove(entry, true); };
      button.onkeydown = event => {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        const index = entries.indexOf(entry);
        const next = event.key === "ArrowRight" ? entries[(index + 1) % entries.length]
          : event.key === "ArrowLeft" ? entries[(index + entries.length - 1) % entries.length]
            : event.key === "Home" ? entries[0] : event.key === "End" ? entries.at(-1) : undefined;
        if (next) { event.preventDefault(); if (!event.repeat) { activate(next); next.button.focus(); } }
        else if (event.key === "Delete") { event.preventDefault(); if (!event.repeat) remove(entry, true); }
      };
      row.append(button, close); root.append(row); entries.push(entry); activate(entry);
    },
    close() { if (active) remove(active, true); else host.empty(); },
    clear() { entries = []; active = undefined; root.replaceChildren(); sync(); },
    retain(keep) {
      const removed = entries.filter(entry => !keep(entry.tab));
      const index = active ? entries.indexOf(active) : 0;
      const original = entries;
      entries = entries.filter(entry => !removed.includes(entry));
      removed.forEach(entry => { entry.row.remove(); });
      if (active && removed.includes(active)) {
        active = undefined;
        const next = original.slice(index + 1).find(entry => entries.includes(entry))
          ?? original.slice(0, index).reverse().find(entry => entries.includes(entry));
        if (next) activate(next); else host.empty();
      }
      sync();
    },
  };
}
