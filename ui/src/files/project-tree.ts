// Scope: #project-files WAI-ARIA directory tree, filename filter/search list, roving keyboard navigation, path reveal, and row context menu.
// Excludes: Active project preview loading and image decoding (project-browser.ts), socket RPC queues (project-files.ts, file-search.ts), and generic menu helpers (shell/menus.ts).
import { toastStack } from "../shell/toasts";
import { copyNotice } from "../shell/clipboard";
import { menuNavigation, showContextMenu } from "../shell/menus";
import { treeItem as item } from "./project-tree-row";
import { projectTreeViewport, type TreeNode } from "./project-tree-viewport";
import { projectTreeSelection, type TreeSelection } from "./project-tree-selection";
import type { AddReferencesResult } from "./file-mentions";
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
  selection: Pick<TreeSelection, "offer">,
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
    const directory = row.ariaExpanded !== null;
    const batch = directory ? undefined : selection.offer(path);
    if (!directory && !batch) return;
    add.hidden = directory;
    add.textContent = batch && batch.paths.length > 1 ? `Add ${String(batch.paths.length)} references to chat` : "Add to chat";
    copy.textContent = batch && batch.paths.length > 1 ? `Copy ${String(batch.paths.length)} paths` : "Copy project path";
    add.autofocus = !add.hidden;
    copy.autofocus = add.hidden;
    // Escape returns focus to the file, including after a right-click.
    row.focus({ preventScroll: true });
    const current = () => offered === offer && !signal.aborted && tree.contains(row) && row.checkVisibility() && row.dataset.path === path && (!batch || batch.current());
    add.onclick = () => {
      if (!menu.matches(":popover-open") || !current()) return;
      menu.hidePopover();
      if (!add.hidden && current()) batch?.add();
    };
    copy.onclick = () => {
      if (!menu.matches(":popover-open") || !current()) return;
      menu.hidePopover();
      if (current()) {
        void clipboard.copy(async () => {
          try { await navigator.clipboard.writeText(batch ? batch.paths.join("\n") : path); }
          finally { if (!current()) clipboard.clear(); }
        }, batch && batch.paths.length > 1 ? "Copied selected paths" : "Copied project path", "Copy failed. Try again.");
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

  menu.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing)) event.preventDefault();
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
  addToChat: (paths: readonly string[], current: () => boolean) => AddReferencesResult,
): {
  control: () => HTMLElement | undefined;
  search: () => void;
  reveal: (path: string) => Promise<void>;
  dispose: () => void;
} {
  const filter = root.querySelector("input");
  const clear = root.querySelector<HTMLButtonElement>(".file-filter button");
  if (!filter || !clear) throw new Error("Missing file filter");
  const collapse = document.createElement("button");
  collapse.type = "button";
  collapse.className = "tree-collapse icon";
  collapse.title = collapse.ariaLabel = "Collapse all folders";
  const glyph = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  glyph.setAttribute("viewBox", "0 0 20 20");
  glyph.setAttribute("aria-hidden", "true");
  const strokes = document.createElementNS("http://www.w3.org/2000/svg", "path");
  strokes.setAttribute("d", "M7 3h10v10M3 7h10v10H3ZM5.5 12h5");
  glyph.append(strokes);
  collapse.append(glyph);
  root.insertBefore(collapse, root.firstChild);
  const tree = document.createElement("div");
  tree.className = "project-tree";
  const folders = document.createElement("div");
  const matches = document.createElement("div");
  folders.role = matches.role = "tree";
  folders.ariaLabel = matches.ariaLabel = "Files";
  matches.hidden = true;
  tree.append(folders, matches);
  root.append(tree);
  const controller = new AbortController();
  const { signal } = controller;
  let matchPreview: string | undefined;
  const selection = projectTreeSelection(tree, {
    addToChat,
    changed() {
      viewport.refreshSelection();
      paintMatches();
      if (menu.matches(":popover-open")) menu.hidePopover();
    },
    control: () => matches.hidden ? viewport.control() : matches.querySelector<HTMLElement>('[tabindex="0"]') ?? filter,
  }, signal);
  const menu = projectTreeMenu(tree, selection, signal);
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
    selection,
    open(path) {
      clearMissing();
      open(path);
    },
    expand(path, expanded) {
      const branch = branches.get(path);
      if (!branch || signal.aborted) return;
      clearMissing();
      selection.view(viewport.visibleFiles(), true);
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

  function collapseState() {
    collapse.hidden = !matches.hidden;
    collapse.disabled = !Array.from(branches.values()).some(branch => branch !== base && branch.expanded);
  }

  // This changes only local expansion. In-flight replies still populate their
  // cache, while the navigation generation retires an awaiting Reveal walk.
  function collapseAll() {
    if (signal.aborted || collapse.hidden || collapse.disabled || !root.isConnected
      || !root.checkVisibility({ visibilityProperty: true }) || root.closest("[inert]")) return;
    navigation++;
    clearMissing();
    selection.view(viewport.visibleFiles(), true);
    for (const branch of branches.values()) if (branch !== base) branch.expanded = false;
    publish();
    viewport.focusFirst();
  }
  collapse.onclick = collapseAll;
  collapse.onkeydown = event => {
    if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing)) event.preventDefault();
  };

  function publish() {
    viewport.replace(snapshot(base));
    collapseState();
    if (matches.hidden) selection.view(viewport.visibleFiles());
  }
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
    matchPreview = undefined;
    selection.view([], true);
    clear.hidden = !filter.value;
    folders.hidden = !!query;
    matches.hidden = !query;
    collapseState();
    if (!query) {
      matches.replaceChildren();
      selection.view(viewport.visibleFiles());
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
        selection.view(paths);
        paintMatches();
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
    } else if (event.key === "Escape" && selection.cancel()) {
      event.preventDefault();
      event.stopPropagation();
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
      if (event.key === "Enter") {
        if (selection.active && row.dataset.path) {
          select(row);
          open(row.dataset.path);
        } else row.click();
      }
    }
  }, { signal });

  function paintMatches() {
    matches.ariaMultiSelectable = selection.active ? "true" : null;
    for (const row of matches.querySelectorAll<HTMLButtonElement>("button[data-path]")) {
      const path = row.dataset.path;
      row.ariaSelected = String(!!path && (selection.active ? selection.has(path) : path === matchPreview));
      row.ariaCurrent = selection.active && path === matchPreview ? "true" : null;
    }
  }

  function select(row: HTMLButtonElement | null) {
    matchPreview = row?.dataset.path;
    paintMatches();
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
    if (selection.active) selection.choose(path, event.shiftKey);
    else {
      select(row);
      open(path);
    }
  }, { signal });

  tree.addEventListener("focusin", event => {
    if (!(event.target instanceof HTMLButtonElement) || !matches.contains(event.target)) return;
    const previous = tree.querySelector<HTMLButtonElement>('[tabindex="0"]:not([hidden] *)');
    if (previous) previous.tabIndex = -1;
    event.target.tabIndex = 0;
  }, { signal });

  tree.addEventListener("keydown", event => {
    const row = event.target;
    if (!(row instanceof HTMLButtonElement) || !matches.contains(row) || event.defaultPrevented
      || event.altKey || (event.ctrlKey && event.metaKey)) return;
    if (selection.active && (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !event.isComposing) selection.all();
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" || event.key === " ") {
      if (event.repeat || event.isComposing || (event.shiftKey && event.key === "Enter")) event.preventDefault();
      else if (selection.active && row.dataset.path) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Enter") {
          select(row);
          open(row.dataset.path);
        } else selection.choose(row.dataset.path, event.shiftKey);
      } else if (event.shiftKey) event.preventDefault();
      return;
    }
    if (event.isComposing || (event.shiftKey && !selection.active)) return;
    const rows = Array.from(matches.querySelectorAll<HTMLButtonElement>("button"));
    if (event.shiftKey) {
      let target: HTMLButtonElement | undefined;
      const position = rows.indexOf(row);
      switch (event.key) {
        case "Home": target = rows[0]; break;
        case "End": target = rows.at(-1); break;
        case "ArrowDown": target = rows[position + 1]; break;
        case "ArrowUp": target = rows[position - 1]; break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      target?.focus();
      if (target?.dataset.path && document.activeElement === target) selection.choose(target.dataset.path, true);
      return;
    }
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
    collapse.remove();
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
