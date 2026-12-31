import { copyNotice } from "../shell/clipboard";
import { menuNavigation, showContextMenu } from "../shell/menus";

export function projectTreeMenu(tree: HTMLElement, addToChat: (path: string) => void, signal: AbortSignal): HTMLElement {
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
  const notice = document.createElement("p");
  notice.className = "project-path-notice";
  notice.role = "status";
  tree.append(notice);
  const clipboard = copyNotice(notice);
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
      if (current()) void clipboard.copy(path, "Copied project path", "Copy failed. Try again.");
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
    notice.remove();
    menu.remove();
  }, { once: true });
  return menu;
}
