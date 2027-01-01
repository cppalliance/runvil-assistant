// Scope: #project-files WAI-ARIA directory tree, filename filter/search list, roving keyboard navigation, path reveal, and row context menu.
// Excludes: Active project preview loading and image decoding (project-browser.ts), socket RPC queues (project-files.ts, file-search.ts), and generic menu helpers (shell/menus.ts).
import { toastStack } from "../shell/toasts";
import { copyNotice } from "../shell/clipboard";
import { menuNavigation, showContextMenu } from "../shell/menus";
import type { FileSearch } from "./file-search";
import type { ProjectEntry as Entry } from "../protocol";

function icon(viewBox: string, ...paths: string[]): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  for (const path of paths) {
    const shape = document.createElementNS(ns, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
  }
  return svg;
}

let folderIcon: SVGSVGElement | undefined;
let fileIcon: SVGSVGElement | undefined;

function glyph(directory: boolean, name: string): Node {
  if (directory) {
    folderIcon ??= icon(
      "0 0 12 12",
      "M8.71875 4.715625c0.15-0.159375 0.4125-0.159375 0.5625 0 0.159375 0.159375 0.159375 0.4125 0 0.571875l-2.821875 2.821875c-0.253125 0.253125-0.665625 0.253125-0.91875 0l-2.821875-2.821875c-0.159375-0.159375-0.159375-0.4125 0-0.571875 0.15-0.159375 0.4125-0.159375 0.5625 0l2.71875 2.71875 2.71875-2.71875z",
    );
    return folderIcon.cloneNode(true);
  }
  const extension = name.split(".").at(-1)?.toLowerCase() ?? "";
  const kinds = [
    ["code", /^(ts|tsx|js|jsx|rs|py|go|c|h|cpp|java|html|css|sh)$/u, "M5 4 1 8l4 4m6-8 4 4-4 4M9 2 7 14"],
    ["config", /^(json|yaml|yml|toml|xml|ini|env|gitignore)$/u, "M2 4h12M2 8h12M2 12h12M5 2v4m6 0v4m-6 0v4"],
    ["markdown", /^(md|mdx|markdown)$/u, "M2 12V4l3 4 3-4v8m3-4 2 3 2-3m-2-4v7"],
    ["image", /^(png|jpg|jpeg|gif|svg|webp|ico)$/u, "M1 2h14v12H1zM1 11l4-4 3 3 3-4 4 5M5 4h.01"],
    ["archive", /^(zip|tar|gz|bz2|xz|7z)$/u, "M2 2h12v12H2zM8 2v3m0 2v2m0 2v3M6 5h4"],
  ] as const;
  const match = kinds.find(([, pattern]) => pattern.test(extension));
  if (match) {
    const svg = icon("0 0 16 16", match[2]);
    svg.classList.add("file-kind");
    svg.dataset.kind = match[0];
    return svg;
  }
  fileIcon ??= icon(
    "0 0 16 16",
    "M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z",
    "M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z",
  );
  return fileIcon.cloneNode(true);
}

function notice(text: string, role = "status"): HTMLElement {
  const message = document.createElement("p");
  message.role = role;
  message.textContent = text;
  return message;
}

function item(path: string, name: string, level: number, directory: boolean, first: boolean) {
  const row = document.createElement("button");
  row.type = "button";
  row.role = "treeitem";
  row.ariaLabel = name;
  row.ariaLevel = String(level);
  row.ariaSelected = "false";
  row.tabIndex = first ? 0 : -1;
  row.title = row.dataset.path = path;
  const label = document.createElement("span");
  label.textContent = name;
  row.append(glyph(directory, name), label);
  return row;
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

  function showMenu(row: HTMLButtonElement, event: MouseEvent | KeyboardEvent) {
    const path = row.dataset.path;
    if (!path || !row.checkVisibility() || signal.aborted) return;
    event.preventDefault();
    if (menu.matches(":popover-open")) menu.hidePopover();
    clipboard.clear();
    add.hidden = row.ariaExpanded !== null;
    add.autofocus = !add.hidden;
    copy.autofocus = add.hidden;
    // Escape returns focus to the file, including after a right-click.
    row.focus({ preventScroll: true });
    const current = () => !signal.aborted && tree.contains(row) && row.checkVisibility() && row.dataset.path === path;
    add.onclick = () => {
      if (!menu.matches(":popover-open")) return;
      menu.hidePopover();
      if (!add.hidden && current()) addToChat(path);
    };
    copy.onclick = () => {
      if (!menu.matches(":popover-open")) return;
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
  const missing = notice("File not found in this folder.");
  let navigation = 0;
  filter.addEventListener("blur", () => {
    navigation++;
  }, { signal });

  // Keep the expanded folders, roving tab stop and scroll position while
  // showing matching paths, including when returning from a preview.
  let cancel: (() => void) | undefined;
  const update = () => {
    navigation++;
    missing.remove();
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
      const row = (matches.hidden ? folders : matches).querySelector("button");
      event.preventDefault();
      if (!row || event.repeat || (event.key === "Enter" && matches.hidden)) return;
      // A programmatic click alone leaves Back focused on the last arrowed row.
      row.focus();
      if (event.key === "Enter") row.click();
    }
  }, { signal });

  async function load(group: HTMLElement, path: string, level: number) {
    group.ariaBusy = "true";
    const loading = notice("Loading directory entries…");
    loading.className = "tree-loading";
    group.replaceChildren(loading);
    let entries: readonly Entry[];
    try {
      entries = await list(path);
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : "Load failed";
      group.replaceChildren(notice(message + (group === folders ? "" : " Collapse and reopen this folder to retry."), "alert"));
      if (group === folders) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry loading files";
        retry.onclick = () => {
          if (signal.aborted || !group.contains(retry)) return;
          filter?.focus();
          void ensureLoaded(group, path, level);
        };
        group.append(retry);
      }
      group.ariaBusy = "false";
      return;
    }
    if (signal.aborted) return;
    const rows = document.createDocumentFragment();
    for (const { name, directory } of entries) {
      if (!name || name === "." || name === ".." || /[/\\]/u.test(name)) continue;
      const row = item(path + "/" + name, name, level, directory, group === folders && !rows.firstChild);
      if (directory) {
        const wrapper = document.createElement("div");
        wrapper.className = "tree-branch";
        wrapper.role = "presentation";
        const branch = document.createElement("div");
        branch.hidden = true;
        branch.role = "group";
        branch.style.setProperty("--tree-depth", String(level));
        row.ariaExpanded = "false";
        row.ariaOwnsElements = [branch];
        wrapper.append(row, branch);
        rows.append(wrapper);
      } else rows.append(row);
    }
    group.replaceChildren(rows.firstChild ? rows : notice("No files in this folder"));
    group.ariaBusy = "false";
  }

  // Expansion and Reveal share a listing even while it is still loading.
  const listings = new WeakMap<HTMLElement, Promise<void>>();
  function ensureLoaded(group: HTMLElement, path: string, level: number) {
    const current = listings.get(group);
    if (current && group.firstElementChild?.role !== "alert") return current;
    const request = load(group, path, level);
    listings.set(group, request);
    return request;
  }

  function select(row: HTMLButtonElement | null) {
    const previous = (matches.hidden ? folders : matches).querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (previous) previous.ariaSelected = "false";
    if (row) row.ariaSelected = "true";
  }

  // Walk only through actual directory entries. Revealing a file never
  // activates it, and a later search or focus change ends the walk.
  const reveal = async (path: string) => {
    if (signal.aborted || !path.startsWith("/project/")) return;
    reset();
    select(null);
    const current = navigation;
    let group: HTMLElement = folders;
    let parent = "/project";
    for (const [level, name] of path.slice("/project/".length).split("/").entries()) {
      await ensureLoaded(group, parent, level + 1);
      if (current !== navigation || document.activeElement !== filter || root.closest("[hidden]")) return;
      const target = parent + "/" + name;
      const row = Array.from(group.querySelectorAll(":scope > button, :scope > .tree-branch > button")).find(
        el => el instanceof HTMLButtonElement && el.dataset.path === target,
      );
      if (row instanceof HTMLButtonElement) {
        if (target === path && row.ariaExpanded === null) {
          select(row);
          row.focus();
          return;
        }
        const branch = row.nextElementSibling;
        if (target !== path && row.ariaExpanded !== null && branch instanceof HTMLElement) {
          row.ariaExpanded = "true";
          branch.hidden = false;
          group = branch;
          parent = target;
          continue;
        }
      }
      if (group.firstElementChild?.role !== "alert") group.append(missing);
      group.lastElementChild?.scrollIntoView({ block: "nearest" });
      return;
    }
  };

  tree.addEventListener("click", event => {
    if (!(event.target instanceof Element) || event.detail > 1) return;
    const row = event.target.closest("button");
    const path = row?.dataset.path;
    if (!row || !path) return;
    missing.remove();
    if (row.ariaExpanded !== null) {
      const branch = row.nextElementSibling;
      if (!(branch instanceof HTMLElement)) return;
      row.ariaExpanded = String(branch.hidden);
      branch.hidden = !branch.hidden;
      if (!branch.hidden) {
        void ensureLoaded(branch, path, Number(row.ariaLevel) + 1);
      }
      return;
    }
    select(row);
    open(path);
  }, { signal });

  tree.addEventListener("focusin", event => {
    if (!(event.target instanceof HTMLButtonElement)) return;
    const previous = tree.querySelector<HTMLButtonElement>('[tabindex="0"]:not([hidden] *)');
    if (previous) previous.tabIndex = -1;
    event.target.tabIndex = 0;
  }, { signal });

  tree.addEventListener("keydown", event => {
    const row = event.target;
    if (
      !(row instanceof HTMLButtonElement)
      || event.defaultPrevented
      || event.isComposing
      || event.ctrlKey
      || event.altKey
      || event.metaKey
      || event.shiftKey
    ) {
      return;
    }
    // Buttons provide native Enter and Space activation.
    if (event.key === "Enter" || event.key === " ") {
      if (event.repeat) event.preventDefault();
      return;
    }
    const rows = Array.from(tree.querySelectorAll<HTMLButtonElement>("button:not([hidden] *)"));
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
        if (row.ariaExpanded === "false") {
          row.click();
        } else if (row.ariaExpanded === "true") {
          row.nextElementSibling?.querySelector("button")?.focus();
        }
        break;
      case "ArrowLeft": {
        const group = row.parentElement?.closest('[role="group"]');
        if (row.ariaExpanded === "true") {
          row.click();
        } else if (group?.role === "group" && group.previousElementSibling instanceof HTMLButtonElement) {
          group.previousElementSibling.focus();
        }
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, { signal });

  void ensureLoaded(folders, "/project", 1);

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
      return root.querySelector<HTMLElement>('[tabindex="0"]:not([hidden] *)') ?? filter;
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
