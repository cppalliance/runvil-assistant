// Scope: #file-tabs strip DOM, snapshot and project tab deduplication, roving keyboard navigation, adjacent tab cycling, and tab reorder and close actions.
// Excludes: Closed-tab reopen history and panel visibility coordination (file-viewer.ts) and generic menu positioning (shell/menus.ts).
import { menuNavigation, showContextMenu } from "../shell/menus";
import type { Snapshot } from "./file-snapshot";
import { fileTabCloseReview } from "./file-tab-close-review";

export type FileTab =
  | { kind: "project"; project: string; path: string }
  | { kind: "snapshot"; file: Snapshot; owner: HTMLButtonElement };

type TabAction = "one" | "others" | "right" | "move-left" | "move-right" | "all" | "pin";
type MenuContext = {
  pinned: boolean;
  hasPins: boolean;
  valid: () => boolean;
  enabled: (which: TabAction) => boolean;
  run: (which: TabAction) => void;
};

const same = (a: FileTab, b: FileTab) =>
  a.kind === "project"
    ? b.kind === "project" && a.project === b.project && a.path === b.path
    : b.kind === "snapshot" && a.file === b.file;

const title = (tab: FileTab) =>
  tab.kind === "project" ? tab.path.slice(tab.path.lastIndexOf("/") + 1) : tab.file.name;

function fileTabMenu(root: HTMLElement): {
  show: (
    event: MouseEvent | KeyboardEvent,
    button: HTMLButtonElement,
    context: MenuContext,
  ) => void;
  dismiss: () => void;
} {
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.role = "menu";
  menu.ariaLabel = "Tab actions";
  menu.popover = "auto";
  let shown: MenuContext | undefined;
  const labels: [TabAction, string][] = [
    ["one", "Close tab"],
    ["others", "Close other tabs"],
    ["right", "Close tabs to right"],
    ["move-left", "Move tab left"],
    ["move-right", "Move tab right"],
    ["all", "Close all tabs…"],
    ["pin", "Pin tab"],
  ];
  const buttons = labels.map(([which, label]) => {
    const action = document.createElement("button");
    action.type = "button";
    action.role = "menuitem";
    action.textContent = label;
    action.autofocus = which === "one";
    menu.append(action);
    return { which, action };
  });
  menuNavigation(menu, buttons.map(item => item.action));
  menu.onbeforetoggle = event => {
    if (event.newState === "closed") shown = undefined;
  };
  root.after(menu);

  function dismiss() {
    shown = undefined;
    if (menu.matches(":popover-open")) menu.hidePopover();
  }

  return {
    dismiss,
    show(event, button, context) {
      if (!button.checkVisibility() || !context.valid()) return;
      event.preventDefault();
      dismiss();
      shown = context;
      for (const { which, action } of buttons) {
        if (which === "pin") action.textContent = context.pinned ? "Unpin tab" : "Pin tab";
        if (which === "others") action.textContent = context.hasPins ? "Close other unpinned tabs" : "Close other tabs";
        if (which === "right") action.textContent = context.hasPins ? "Close unpinned tabs to right" : "Close tabs to right";
        action.disabled = !context.enabled(which);
        action.onclick = () => {
          if (shown !== context || !menu.matches(":popover-open") || action.disabled
            || !context.valid() || !context.enabled(which)) return;
          dismiss();
          context.run(which);
        };
      }
      // A pointer menu owns focus just like Shift+F10, without selecting a tab.
      button.focus({ preventScroll: true });
      showContextMenu(menu, event instanceof MouseEvent ? event : button.getBoundingClientRect());
    },
  };
}

// One window's identities; project bytes belong only to the active renderer.
export function fileTabs(
  root: HTMLElement,
  host: {
    activate: (tab: FileTab) => void;
    empty: () => void;
    closed: (tab: FileTab) => void;
  },
): {
  open: (tab: FileTab) => void;
  close: () => void;
  clear: () => void;
  retain: (keep: (tab: FileTab) => boolean) => void;
  current: () => FileTab | undefined;
  // Select the adjacent live tab in visible order; zero or one never reloads.
  selectAdjacent: (direction: "previous" | "next") => void;
} {
  type Entry = { tab: FileTab; row: HTMLElement; button: HTMLButtonElement; pinned: boolean };
  let entries: Entry[] = [];
  let active: Entry | undefined;
  const menu = fileTabMenu(root);
  let confirmation: ReturnType<typeof fileTabCloseReview> | undefined;
  const dismissReview = () => { confirmation?.dismiss(); };
  function reviewAll(opener: HTMLButtonElement) {
    const captured = [...entries];
    (confirmation ??= fileTabCloseReview()).open(opener, captured.length, () => {
      if (entries.length !== captured.length || entries.some((entry, index) => entry !== captured[index])) return;
      remove(captured, true);
    });
  }

  function sync() {
    root.hidden = !entries.length;
    for (const entry of entries) {
      entry.button.ariaSelected = String(entry === active);
      entry.button.tabIndex = entry === active ? 0 : -1;
      entry.row.className = entry.pinned ? "pinned-file-tab" : "";
      entry.button.ariaDescription = entry.pinned ? "Pinned tab" : null;
    }
  }

  function activate(entry: Entry) {
    menu.dismiss();
    active = entry;
    sync();
    host.activate(entry.tab);
    entry.button.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function remove(candidates: Entry[], remember: boolean) {
    const removed = entries.filter(entry => candidates.includes(entry));
    if (!removed.length) return;
    dismissReview();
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
      if (next) {
        activate(next);
      } else {
        sync();
        host.empty();
      }
    } else {
      sync();
    }
    if (focused) active?.button.focus();
  }

  return {
    current: () => active?.tab,
    selectAdjacent(direction) {
      if (!active || entries.length < 2) return;
      const index = entries.indexOf(active);
      const step = direction === "next" ? 1 : -1;
      const next = entries[(index + step + entries.length) % entries.length];
      if (next) activate(next);
    },
    open(tab) {
      const existing = entries.find(entry => same(entry.tab, tab));
      if (existing) {
        existing.tab = tab;
        activate(existing);
        return;
      }
      const row = document.createElement("div");
      dismissReview();
      row.role = "presentation";
      const button = document.createElement("button");
      button.type = "button";
      button.role = "tab";
      button.textContent = title(tab);
      button.title = tab.kind === "project" ? tab.path : tab.file.name;
      const close = document.createElement("button");
      close.type = "button";
      close.className = "close-file-tab";
      close.textContent = "×";
      close.ariaLabel = "Close " + title(tab);
      const entry = { tab, row, button, pinned: false };
      button.onclick = () => {
        activate(entry);
      };
      close.onclick = () => {
        if (entries.includes(entry)) remove([entry], true);
      };
      const showMenu = (event: MouseEvent | KeyboardEvent) => {
        const pin = !entry.pinned;
        const candidates = (which: "others" | "right") => entries.filter((candidate, position) =>
          !candidate.pinned && (which === "others" ? candidate !== entry : position > entries.indexOf(entry)));
        menu.show(event, button, {
          pinned: entry.pinned,
          hasPins: entries.some(candidate => candidate.pinned),
          valid: () => entries.includes(entry) && root.contains(row) && button.checkVisibility(),
          enabled(which) {
            const index = entries.indexOf(entry);
            if (index < 0) return false;
            if (which === "pin") return entry.pinned !== pin;
            if (which === "others" || which === "right") return candidates(which).length > 0;
            if (which === "all") return entries.length > 1;
            if (which === "move-right") return index < entries.length - 1;
            if (which === "move-left") return index > 0;
            return true;
          },
          run(which) {
            if (which === "pin") {
              dismissReview();
              entry.pinned = pin;
              sync();
              button.focus({ preventScroll: true });
              return;
            }
            if (which === "all") { reviewAll(button); return; }
            const currentIndex = entries.indexOf(entry);
            if (which === "move-left" || which === "move-right") {
              dismissReview();
              const nextIndex = currentIndex + (which === "move-left" ? -1 : 1);
              const neighbor = entries[nextIndex];
              if (!neighbor) return;
              entries[currentIndex] = neighbor;
              entries[nextIndex] = entry;
              root.insertBefore(which === "move-left" ? row : neighbor.row,
                which === "move-left" ? neighbor.row : row);
              button.focus({ preventScroll: true });
              return;
            }
            const selected = which === "one" ? [entry] : candidates(which);
            remove(selected, true);
          },
        });
      };
      row.oncontextmenu = showMenu;
      button.onkeydown = event => {
        if (
          !event.defaultPrevented
          && !event.isComposing
          && !event.ctrlKey
          && !event.metaKey
          && !event.altKey
          && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
        ) {
          event.preventDefault();
          if (!event.repeat) showMenu(event);
          return;
        }
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        const index = entries.indexOf(entry);
        let next: Entry | undefined;
        if (event.key === "ArrowRight") next = entries[(index + 1) % entries.length];
        else if (event.key === "ArrowLeft") next = entries[(index + entries.length - 1) % entries.length];
        else if (event.key === "Home") next = entries[0];
        else if (event.key === "End") next = entries.at(-1);
        if (next) {
          event.preventDefault();
          if (!event.repeat) {
            activate(next);
            next.button.focus();
          }
        } else if (event.key === "Delete") {
          event.preventDefault();
          if (!event.repeat) remove([entry], true);
        }
      };
      row.append(button, close);
      root.append(row);
      entries.push(entry);
      activate(entry);
    },
    close() {
      if (active) remove([active], true);
      else host.empty();
    },
    clear() {
      dismissReview();
      menu.dismiss();
      entries = [];
      active = undefined;
      root.replaceChildren();
      sync();
    },
    retain(keep) {
      remove(entries.filter(entry => !keep(entry.tab)), false);
    },
  };
}
