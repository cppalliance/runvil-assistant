// Scope: Transcript .file-reference context menu (Open file and Copy path) for pointer and keyboard invocation.
// Excludes: Reference button creation and WeakMap registry (project-reference.ts) and generic menu navigation (shell/menus.ts).
import { menuNavigation, showContextMenu } from "../shell/menus";
import { referencePath } from "./project-reference";

export function referenceMenu(root: HTMLElement, copyPath: (path: string) => Promise<void>): () => void {
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.role = "menu";
  menu.ariaLabel = "File actions";
  menu.popover = "auto";
  let owner: HTMLButtonElement | undefined;
  menu.onbeforetoggle = event => {
    if (event.newState === "closed") owner = undefined;
  };

  function dismiss() {
    if (menu.matches(":popover-open")) menu.hidePopover();
  }

  function item(label: string, run: (button: HTMLButtonElement, path: string) => void) {
    const action = document.createElement("button");
    action.type = "button";
    action.role = "menuitem";
    action.textContent = label;
    action.onclick = () => {
      const button = owner;
      dismiss();
      // Switching chats detaches the old transcript. Removing a project revokes its paths.
      if (!button?.isConnected || button.disabled || !root.contains(button)) return;
      const path = referencePath(button);
      if (path) run(button, path);
    };
    return action;
  }

  const open = item("Open file", button => {
    button.click();
  });
  const copy = item("Copy path", (_, path) => {
    void copyPath(path);
  });
  open.autofocus = true;
  menu.append(open, copy);
  menuNavigation(menu, [open, copy]);
  document.body.append(menu);

  function show(event: MouseEvent | KeyboardEvent) {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const button = event.target.closest("button.file-reference");
    if (!(button instanceof HTMLButtonElement) || button.disabled || !referencePath(button)) return;
    event.preventDefault();
    dismiss();
    // Escape restores the originating reference even for a pointer invocation.
    button.focus({ preventScroll: true });
    owner = button;
    showContextMenu(menu, event instanceof MouseEvent ? event : button.getBoundingClientRect());
  }

  root.addEventListener("contextmenu", show);
  root.addEventListener("keydown", event => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      show(event);
    }
  });
  return dismiss;
}
