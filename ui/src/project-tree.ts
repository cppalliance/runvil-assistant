import { menuNavigation } from "./menus";
import type { ProjectEntry as Entry } from "./protocol";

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

const folder = icon("0 0 12 12",
  "M8.71875 4.715625c0.15-0.159375 0.4125-0.159375 0.5625 0 0.159375 0.159375 0.159375 0.4125 0 0.571875l-2.821875 2.821875c-0.253125 0.253125-0.665625 0.253125-0.91875 0l-2.821875-2.821875c-0.159375-0.159375-0.159375-0.4125 0-0.571875 0.15-0.159375 0.4125-0.159375 0.5625 0l2.71875 2.71875 2.71875-2.71875z");
const file = icon("0 0 16 16",
  "M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z",
  "M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z");

function notice(text: string, role = "status"): HTMLElement {
  const message = document.createElement("p");
  message.role = role;
  message.textContent = text;
  return message;
}

// Only explicit file activation opens a preview. Navigating and expanding
// folders never reads a file or changes the selected preview.
export function projectTree(
  root: HTMLElement,
  list: (path: string) => Promise<readonly Entry[]>,
  open: (path: string) => void,
  addToChat: (path: string) => void,
): () => void {
  const tree = document.createElement("div");
  tree.className = "project-tree";
  tree.role = "tree";
  tree.ariaLabel = "Files";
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
  menu.append(add);
  menuNavigation(menu, [add]);
  root.replaceChildren(tree, menu);
  const controller = new AbortController();
  const { signal } = controller;

  function showMenu(row: HTMLButtonElement, event: MouseEvent | KeyboardEvent) {
    const path = row.dataset.path;
    if (!path || row.ariaExpanded !== null) return;
    event.preventDefault();
    if (menu.matches(":popover-open")) menu.hidePopover();
    // Escape returns focus to the file, including after a right-click.
    row.focus({ preventScroll: true });
    add.onclick = () => {
      if (!menu.matches(":popover-open")) return;
      menu.hidePopover();
      addToChat(path);
    };
    menu.showPopover();
    const bounds = row.getBoundingClientRect();
    const fit = (value: number, max: number) => Math.max(8, Math.min(value, max - 8)).toString() + "px";
    menu.style.left = fit(event instanceof MouseEvent ? event.clientX : bounds.left, innerWidth - menu.offsetWidth);
    menu.style.top = fit(event instanceof MouseEvent ? event.clientY : bounds.bottom, innerHeight - menu.offsetHeight);
  }

  tree.addEventListener("contextmenu", event => {
    const row = event.target instanceof Element && event.target.closest("button");
    if (row) showMenu(row, event);
  }, { signal });

  async function load(group: HTMLElement, path: string, level: number) {
    group.ariaBusy = "true";
    group.replaceChildren(notice("Loading directory entries…"));
    let entries: readonly Entry[];
    try {
      entries = await list(path);
    } catch (error) {
      if (signal.aborted) return;
      group.replaceChildren(notice(error instanceof Error ? error.message : "Load failed", "alert"));
      group.ariaBusy = "false";
      return;
    }
    if (signal.aborted) return;
    const rows = document.createDocumentFragment();
    for (const { name, directory } of entries) {
      if (!name || name === "." || name === ".." || /[/\\]/u.test(name)) continue;
      const row = document.createElement("button");
      row.type = "button";
      row.role = "treeitem";
      row.ariaLabel = name;
      row.ariaLevel = String(level);
      row.ariaSelected = "false";
      row.tabIndex = group === tree && !rows.firstChild ? 0 : -1;
      row.title = row.dataset.path = path + "/" + name;
      const label = document.createElement("span");
      label.textContent = name;
      row.append((directory ? folder : file).cloneNode(true), label);
      rows.append(row);
      if (directory) {
        const branch = document.createElement("div");
        branch.hidden = true;
        branch.role = "group";
        branch.style.setProperty("--tree-depth", String(level));
        row.ariaExpanded = "false";
        row.ariaOwnsElements = [branch];
        rows.append(branch);
      }
    }
    group.replaceChildren(rows.firstChild ? rows : notice("No files in this folder"));
    group.ariaBusy = "false";
  }

  tree.addEventListener("click", event => {
    if (!(event.target instanceof Element) || event.detail > 1) return;
    const row = event.target.closest("button");
    const path = row?.dataset.path;
    if (!row || !path) return;
    if (row.ariaExpanded !== null) {
      const branch = row.nextElementSibling;
      if (!(branch instanceof HTMLElement)) return;
      row.ariaExpanded = String(branch.hidden);
      branch.hidden = !branch.hidden;
      // A quick collapse and reopen shares the pending listing. A failed
      // folder retries on its next expansion without disturbing siblings.
      if (!branch.hidden && (!branch.firstChild || branch.firstElementChild?.role === "alert")) {
        void load(branch, path, Number(row.ariaLevel) + 1);
      }
      return;
    }
    const previous = tree.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (previous) previous.ariaSelected = "false";
    row.ariaSelected = "true";
    open(path);
  }, { signal });

  tree.addEventListener("focusin", event => {
    if (!(event.target instanceof HTMLButtonElement)) return;
    const previous = tree.querySelector<HTMLButtonElement>('[tabindex="0"]');
    if (previous) previous.tabIndex = -1;
    event.target.tabIndex = 0;
  }, { signal });

  tree.addEventListener("keydown", event => {
    const row = event.target;
    if (!(row instanceof HTMLButtonElement) || event.defaultPrevented || event.isComposing
      || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      showMenu(row, event);
      return;
    }
    if (event.shiftKey) return;
    // Buttons provide native Enter and Space activation.
    if (event.key === "Enter" || event.key === " ") {
      if (event.repeat) event.preventDefault();
      return;
    }
    const rows = Array.from(tree.querySelectorAll<HTMLButtonElement>("button:not([hidden] *)"));
    const index = rows.indexOf(row);
    switch (event.key) {
      case "Home": rows[0]?.focus(); break;
      case "End": rows.at(-1)?.focus(); break;
      case "ArrowDown": rows[index + 1]?.focus(); break;
      case "ArrowUp": rows[index - 1]?.focus(); break;
      case "ArrowRight":
        if (row.ariaExpanded === "false") row.click();
        else if (row.ariaExpanded === "true") row.nextElementSibling?.querySelector("button")?.focus();
        break;
      case "ArrowLeft": {
        const group = row.parentElement;
        if (row.ariaExpanded === "true") row.click();
        else if (group !== tree && group?.previousElementSibling instanceof HTMLButtonElement) {
          group.previousElementSibling.focus();
        }
        break;
      }
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, { signal });

  void load(tree, "/project", 1);
  return () => {
    controller.abort();
    add.onclick = null;
    menu.remove();
    tree.remove();
  };
}
