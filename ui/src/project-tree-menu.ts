import { menuNavigation, showContextMenu } from "./menus";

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
  menu.append(add);
  menuNavigation(menu, [add]);
  tree.after(menu);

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
    add.onclick = null;
    menu.remove();
  }, { once: true });
  return menu;
}
