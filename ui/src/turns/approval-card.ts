// Scope: One permission card's request display, decision controls, and local keyboard/focus lifecycle.
// Excludes: Exact request authority, transport, approval policy, and reconnect reconciliation.

import type { Decision } from "../protocol";
import { menuNavigation, showContextMenu } from "../shell/menus";
import { permissionDetails, type Permission } from "./tool-description";

export function approvalCard(tool: string, event: Permission, decide: (decision: Decision) => boolean): {
  element: HTMLElement; dispose: () => void;
} {
  let active = true;
  let sending = false;
  const section = document.createElement("section");
  section.className = "approval permission-card";
  section.tabIndex = -1;
  section.ariaLabel = "Permission requested · " + tool;
  const heading = document.createElement("h2");
  heading.textContent = "Allow " + tool + "?";
  const actions = document.createElement("div");
  actions.className = "approval-actions";
  const content = document.createElement("div");
  content.className = "approval-content";
  content.append(heading, permissionDetails(event));
  const menu = document.createElement("div");
  menu.className = "approval-options";
  menu.id = "approval-options-" + crypto.randomUUID();
  menu.popover = "auto";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Approval options");
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.textContent = "Approval options";
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-controls", menu.id);
  trigger.setAttribute("aria-expanded", "false");
  let opened = false;
  const buttons = new Map<Decision, HTMLButtonElement>();
  const turnHelp = document.createElement("p");
  turnHelp.id = "turn-approval-help-" + crypto.randomUUID();
  turnHelp.textContent =
    "Allow remaining approvals for this turn covers this request and all later tool approval requests in this turn. Other chats and future turns keep their existing approval settings.";
  const choices = [
    ["Deny", "deny"],
    ["Allow once", "once"],
    ["Allow remaining approvals for this turn", "turn"],
    ["Disable approvals until restart", "disableApprovals"],
  ] as const;
  for (const [label, decision] of choices) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-label", label);
    buttons.set(decision, button);
    if (decision === "once") button.className = "allow";
    if (decision === "turn") {
      button.setAttribute("aria-describedby", turnHelp.id);
    }
    button.onclick = () => {
      if (!active || sending || !section.isConnected || !decide(decision)) return;
      sending = true;
      if (opened) menu.hidePopover();
      actions.replaceChildren();
      menu.replaceChildren();
      heading.textContent = "Sending decision…";

    };
    if (decision === "once" || decision === "deny") {
      const hint = document.createElement("kbd");
      hint.textContent = decision === "once" ? "Enter" : "Esc";
      hint.setAttribute("aria-hidden", "true");
      button.append(hint);
      actions.append(button);
    } else {
      button.setAttribute("role", "menuitem");
      menu.append(button);
      if (decision === "turn") menu.append(turnHelp);
    }
  }
  const processHelp = document.createElement("p");
  processHelp.textContent = "Disables approval questions across chats and future turns until the app restarts. Review can be re-enabled from the approval mode control.";
  menu.append(processHelp);
  actions.append(trigger);
  section.append(content, actions, menu);
  const menuItems = [...buttons.values()].filter(button => button.getAttribute("role") === "menuitem");
  menuNavigation(menu, menuItems);
  const reposition = () => {
    if (active && opened && section.isConnected) showContextMenu(menu, trigger.getBoundingClientRect());
  };
  menu.addEventListener("beforetoggle", event => {
    opened = event.newState === "open";
    trigger.setAttribute("aria-expanded", String(opened));
    if (opened) window.addEventListener("resize", reposition);
    else window.removeEventListener("resize", reposition);
  });
  menu.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    menu.hidePopover();
    trigger.focus({ preventScroll: true });
  });
  trigger.onclick = () => {
    if (!active || sending || !section.isConnected) return;
    if (opened) menu.hidePopover();
    else {
      showContextMenu(menu, trigger.getBoundingClientRect());
      menuItems[0]?.focus({ preventScroll: true });
    }
  };
  section.addEventListener("keydown", event => {
    if ((event.repeat || event.isComposing) && (event.key === "Enter" || event.key === "Escape")) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.defaultPrevented || opened || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest("input,textarea,select,[contenteditable],[role='dialog'],[role='menu']")) return;
    const decision = event.key === "Escape" ? "deny" : event.key === "Enter" && !target.closest("button,a") ? "once" : undefined;
    if (!decision) return;
    event.preventDefault();
    event.stopPropagation();
    buttons.get(decision)?.click();
  });
  const frame = requestAnimationFrame(() => {
    if (active && !sending && section.isConnected && section.checkVisibility() && document.hasFocus()
      && document.activeElement === document.body && !document.querySelector("dialog[open],:popover-open")) buttons.get("once")?.focus({ preventScroll: true });
  });
  return { element: section, dispose() {
    active = false;
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", reposition);
    if (opened) menu.hidePopover();
    section.remove();
  } };
}
