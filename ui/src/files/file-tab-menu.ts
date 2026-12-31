import { menuNavigation, showContextMenu } from "../shell/menus";

type TabClose = "one" | "others" | "right";
type Context = { valid: () => boolean; close: (which: TabClose) => void };

export function fileTabMenu(root: HTMLElement): {
  show: (event: MouseEvent | KeyboardEvent, button: HTMLButtonElement,
    context: Context & { others: boolean; right: boolean }) => void;
  dismiss: () => void;
} {
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.role = "menu";
  menu.ariaLabel = "Tab actions";
  menu.popover = "auto";
  let shown: Context | undefined;
  const labels: [TabClose, string][] = [["one", "Close tab"], ["others", "Close other tabs"], ["right", "Close tabs to right"]];
  const buttons = labels.map(([which, label]) => {
    const action = document.createElement("button");
    action.type = "button"; action.role = "menuitem"; action.textContent = label;
    action.autofocus = which === "one";
    action.onclick = () => {
      if (!menu.matches(":popover-open") || action.disabled) return;
      const context = shown;
      dismiss();
      if (context?.valid()) context.close(which);
    };
    menu.append(action);
    return { which, action };
  });
  menuNavigation(menu, buttons.map(item => item.action));
  menu.onbeforetoggle = event => { if (event.newState === "closed") shown = undefined; };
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
      for (const { which, action } of buttons) action.disabled = which !== "one" && !context[which];
      // A pointer menu owns focus just like Shift+F10, without selecting a tab.
      button.focus({ preventScroll: true });
      showContextMenu(menu, event instanceof MouseEvent ? event : button.getBoundingClientRect());
    },
  };
}
