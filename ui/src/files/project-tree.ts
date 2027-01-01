// Scope: #project-files WAI-ARIA directory tree, filename filter/search list, roving keyboard navigation, path reveal, and row context menu.
// Excludes: Active project preview loading and image decoding (project-browser.ts), socket RPC queues (project-files.ts, file-search.ts), and generic menu helpers (shell/menus.ts).
import { toastStack } from "../shell/toasts";
import { copyNotice } from "../shell/clipboard";
import { menuNavigation, showContextMenu } from "../shell/menus";
import { treeItem as item } from "./project-tree-row";
import { projectTreeViewport, type TreeNode } from "./project-tree-viewport";
import type { FileSearch } from "./file-search";
import type { ProjectEntry as Entry } from "../protocol";

function notice(text: string, role = "status"): HTMLElement {
  const message = document.createElement("p");
  message.role = role;
  message.textContent = text;
  return message;
}

export function projectTreeMenu(
  tree: HTMLElement,
  addToChat: (path: string) => void,
  signal: AbortSignal,
): HTMLElement {
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.role = "menu";
  menu.ariaLabel = "File actions";
  menu.popover = "auto";
  const add = document.createElement("button");
  add.type = "button";
  add.role = "menuitem";
  add.autofocus = true;
  add.textContent = "Add to chat";
  const copy = document.createElement("button");
  copy.type = "button";
  copy.role = "menuitem";
  copy.textContent = "Copy project path";
  const clipboard = copyNotice(toastStack(document));
  menu.append(add, copy);
  menuNavigation(menu, [add, copy]);
  tree.after(menu);

  let offer = 0;
  function showMenu(row: HTMLButtonElement, event: MouseEvent | KeyboardEvent) {
    const path = row.dataset.path;
    if (!path || !row.checkVisibility() || signal.aborted) return;
    event.preventDefault();
    if (menu.matches(":popover-open")) menu.hidePopover();
    clipboard.clear();
    const offered = ++offer;
    add.hidden = row.ariaExpanded !== null;
    add.autofocus = !add.hidden;
    copy.autofocus = add.hidden;
    // Escape returns focus to the file, including after a right-click.
    row.focus({ preventScroll: true });
    const current = () => offered === offer && !signal.aborted && tree.contains(row) && row.checkVisibility() && row.dataset.path === path;
    add.onclick = () => {
      if (!menu.matches(":popover-open") || !current()) return;
      menu.hidePopover();
      if (!add.hidden && current()) addToChat(path);
    };
    copy.onclick = () => {
      if (!menu.matches(":popover-open") || !current()) return;
      menu.hidePopover();
      if (current()) {
        void clipboard.copy(path, "Copied project path", "Copy failed. Try again.");
      }
    };
    showContextMenu(menu, event instanceof MouseEvent ? event : row.getBoundingClientRect());
  }

  tree.addEventListener("contextmenu", event => {
    const row = event.target instanceof Element && event.target.closest("button");
    if (row) showMenu(row, event);
  }, { signal });

  tree.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    if (event.target instanceof HTMLButtonElement) showMenu(event.target, event);
  }, { signal });

  signal.addEventListener("abort", () => {
    add.onclick = copy.onclick = null;
    clipboard.clear();
    menu.remove();
  }, { once: true });
  return menu;
}

// Only explicit file activation opens a preview. Navigating and expanding
// folders never reads a file or changes the selected preview.
export function projectTree(
  root: HTMLElement,
  list: (path: string) => Promise<readonly Entry[]>,
  search: FileSearch,
  open: (path: string) => void,
  addToChat: (path: string) => void,
): {
  control: () => HTMLElement | undefined;
  search: () => void;
  reveal: (path: string) => Promise<void>;
  dispose: () => void;
} {
  const filter = root.querySelector("input");
  const clear = root.querySelector<HTMLButtonElement>(".file-filter button");
  if (!filter || !clear) throw new Error("Missing file filter");
  const tree = document.createElement("div");
  tree.className = "project-tree";
  tree.role = "tree";
  tree.ariaLabel = "Files";
  const folders = document.createElement("div");
  const matches = document.createElement("div");
  matches.hidden = true;
  tree.append(folders, matches);
  root.append(tree);
  const controller = new AbortController();
  const { signal } = controller;
  const menu = projectTreeMenu(tree, addToChat, signal);
  const missing = notice("");
  missing.className = "tree-missing";
  type Branch = {
    path: string;
    expanded: boolean;
    entries?: readonly Entry[];
    error?: string;
    pending?: Promise<void>;
    loading: boolean;
  };
  const branches = new Map<string, Branch>();
  const base: Branch = { path: "/project", expanded: true, loading: false };
  branches.set(base.path, base);
  const viewport = projectTreeViewport(folders, {
    open(path) {
      clearMissing();
      open(path);
    },
    expand(path, expanded) {
      const branch = branches.get(path);
      if (!branch || signal.aborted) return;
      clearMissing();
      branch.expanded = expanded;
      if (expanded) void ensureLoaded(branch);
      publish();
    },
  }, signal);

  function snapshot(branch: Branch): readonly TreeNode[] {
    if (branch.loading) return [{ kind: "notice", id: branch.path + ":loading", message: "Loading directory entries…", tone: "loading" }];
    if (branch.error !== undefined) return [{
      kind: "notice", id: branch.path + ":error", tone: "error",
      message: branch.error + (branch === base ? "" : " Collapse and reopen this folder to retry."),
      retry: branch === base ? () => { filter?.focus(); void ensureLoaded(branch); } : undefined,
    }];
    const children: TreeNode[] = (branch.entries ?? []).map(({ name, directory }) => {
      const path = branch.path + "/" + name;
      if (!directory) return { kind: "file", path, name };
      let child = branches.get(path);
      if (!child) {
        child = { path, expanded: false, loading: false };
        branches.set(path, child);
      }
      return { kind: "folder", path, name, expanded: child.expanded, children: snapshot(child) };
    });
    if (branch.entries && !children.length) children.push({ kind: "notice", id: branch.path + ":empty", tone: "status", message: "No files in this folder" });
    return children;
  }

  function publish() { viewport.replace(snapshot(base)); }
  function clearMissing() { missing.remove(); }

  // Expansion and Reveal share the same in-flight request, independent of
  // whether that directory currently has a mounted DOM row.
  function ensureLoaded(branch: Branch): Promise<void> {
    if (branch.pending) return branch.pending;
    if (branch.entries) return Promise.resolve();
    branch.loading = true;
    branch.error = undefined;
    publish();
    branch.pending = (async () => {
      try {
        const entries = await list(branch.path);
        if (signal.aborted) return;
        branch.entries = entries.filter(({ name }) => name && name !== "." && name !== ".." && !/[/\\]/u.test(name));
      } catch (error) {
        if (signal.aborted) return;
        branch.error = error instanceof Error ? error.message : "Load failed";
      } finally {
        branch.pending = undefined;
        branch.loading = false;
        if (!signal.aborted) publish();
      }
    })();
    return branch.pending;
  }
  let navigation = 0;
  filter.addEventListener("blur", () => {
    navigation++;
  }, { signal });

  // Keep the expanded folders, roving tab stop and scroll position while
  // showing matching paths, including when returning from a preview.
  let cancel: (() => void) | undefined;
  const update = () => {
    navigation++;
    clearMissing();
    cancel?.();
    cancel = undefined;
    const query = filter.value.trim();
    clear.hidden = !filter.value;
    folders.hidden = !!query;
    matches.hidden = !query;
    if (!query) {
      matches.replaceChildren();
      return;
    }
    matches.replaceChildren(notice("Searching files…"));
    cancel = search(query, paths => {
      cancel = undefined;
      if (paths === undefined) {
        filter.value = "";
        update();
      } else if (!paths) {
        matches.replaceChildren(notice("Unable to search files", "alert"));
      } else if (!paths.length) {
        matches.replaceChildren(notice("No matching files"));
      } else {
        const rows = paths.map((path, index) => item(path, path.slice("/project/".length), 1, false, index === 0));
        matches.replaceChildren(...rows);
      }
    });
  };

  const reset = () => {
    filter.value = "";
    update();
    filter.focus();
  };

  filter.addEventListener("input", update, { signal });
  clear.addEventListener("click", reset, { signal });
  root.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || menu.matches(":popover-open")) return;
    if (
      event.target instanceof HTMLButtonElement
      && event.target.role === "treeitem"
      && tree.contains(event.target)
      && !event.ctrlKey
      && !event.metaKey
      && !event.altKey
      && !event.repeat
      && /^[^\s\p{C}]$/u.test(event.key)
    ) {
      event.preventDefault();
      event.stopPropagation();
      filter.value = event.key;
      filter.focus();
      filter.setSelectionRange(event.key.length, event.key.length);
      update();
    } else if (event.key === "Escape" && filter.value) {
      event.preventDefault();
      event.stopPropagation();
      reset();
    } else if (
      event.target === filter
      && !event.ctrlKey
      && !event.metaKey
      && !event.altKey
      && !event.shiftKey
      && (event.key === "ArrowDown" || event.key === "Enter")
    ) {
      event.preventDefault();
      if (event.repeat || (event.key === "Enter" && matches.hidden)) return;
      if (matches.hidden) { viewport.focusFirst(); return; }
      const row = matches.querySelector("button");
      if (!row) return;
      // A programmatic click alone leaves Back focused on the last arrowed row.
      row.focus();
      if (event.key === "Enter") row.click();
    }
  }, { signal });

  function select(row: HTMLButtonElement | null) {
    const previous = matches.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (previous) previous.ariaSelected = "false";
    if (row) row.ariaSelected = "true";
  }

  // Walk only through actual directory entries. Revealing a file never
  // activates it, and a later search or focus change ends the walk.
  const reveal = async (path: string) => {
    if (signal.aborted || !path.startsWith("/project/")) return;
    reset();
    viewport.clearSelection();
    select(null);
    const current = navigation;
    let branch = base;
    for (const name of path.slice("/project/".length).split("/")) {
      await ensureLoaded(branch);
      if (current !== navigation || document.activeElement !== filter || root.closest("[hidden]")) return;
      const target = branch.path + "/" + name;
      const entry = branch.entries?.find(entry => entry.name === name);
      if (entry) {
        if (target === path && !entry.directory) {
          viewport.focusFile(path);
          return;
        }
        const child = branches.get(target);
        if (target !== path && entry.directory && child) {
          child.expanded = true;
          branch = child;
          publish();
          continue;
        }
      }
      if (branch.error === undefined) {
        missing.textContent = `File not found: ${path}`;
        tree.append(missing);
      }
      return;
    }
  };

  tree.addEventListener("click", event => {
    if (!(event.target instanceof Element) || !matches.contains(event.target) || event.detail > 1) return;
    const row = event.target.closest("button");
    const path = row?.dataset.path;
    if (!row || !path) return;
    clearMissing();
    select(row);
    open(path);
  }, { signal });

  tree.addEventListener("focusin", event => {
    if (!(event.target instanceof HTMLButtonElement) || !matches.contains(event.target)) return;
    const previous = tree.querySelector<HTMLButtonElement>('[tabindex="0"]:not([hidden] *)');
    if (previous) previous.tabIndex = -1;
    event.target.tabIndex = 0;
  }, { signal });

  tree.addEventListener("keydown", event => {
    const row = event.target;
    if (
      !(row instanceof HTMLButtonElement)
      || !matches.contains(row)
      || event.defaultPrevented
      || event.ctrlKey
      || event.altKey
      || event.metaKey
      || event.shiftKey
    ) {
      return;
    }
    // Buttons provide native Enter and Space activation.
    if (event.key === "Enter" || event.key === " ") {
      if (event.repeat || event.isComposing) event.preventDefault();
      return;
    }
    if (event.isComposing) return;
    const rows = Array.from(matches.querySelectorAll<HTMLButtonElement>("button"));
    const index = rows.indexOf(row);
    switch (event.key) {
      case "Home":
        rows[0]?.focus();
        break;
      case "End":
        rows.at(-1)?.focus();
        break;
      case "ArrowDown":
        rows[index + 1]?.focus();
        break;
      case "ArrowUp":
        rows[index - 1]?.focus();
        break;
      case "ArrowRight":
      case "ArrowLeft":
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, { signal });

  void ensureLoaded(base);

  const dispose = () => {
    navigation++;
    cancel?.();
    filter.value = "";
    clear.hidden = true;
    controller.abort();
    tree.remove();
  };

  return {
    control: () => {
      if (signal.aborted) return undefined;
      return (matches.hidden ? viewport.control() : matches.querySelector<HTMLElement>('[tabindex="0"]')) ?? filter;
    },
    search() {
      if (signal.aborted) return;
      navigation++;
      filter.focus();
      filter.select();
    },
    reveal,
    dispose,
  };
}
