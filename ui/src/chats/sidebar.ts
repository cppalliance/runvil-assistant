// Scope: Sidebar DOM rows, section fold/options popovers, context menus, rename dialog, activity badges, and Alt+1..9 shortcuts.
// Excludes: Sidebar list coordination (chat-list.ts), project folders (files/projects.ts), and read state (read-state.ts).
import type { ProjectPin } from "../files/projects";
import type { Chat } from "./chat";
import type { ReadBatch } from "./read-state";

const approvalDescriptions = new WeakMap<HTMLButtonElement, string>();
const readDescriptions = new WeakMap<HTMLButtonElement, string>();
const outcomeDescriptions = new WeakMap<HTMLButtonElement, string>();
const rowViews = new WeakMap<HTMLButtonElement, { status: HTMLElement; sync: () => void }>();

function describe(button: HTMLButtonElement) {
  const text = [approvalDescriptions.get(button), outcomeDescriptions.get(button), readDescriptions.get(button)].filter(Boolean).join(" · ");
  if (text) button.setAttribute("aria-description", text);
  else button.removeAttribute("aria-description");
}

export function markApproval(chat: Chat, approval: string | null): void {
  // A completed reply may already have set an unread description.
  if (!approval && !chat.button.classList.contains("waiting")) return;
  chat.button.classList.toggle("waiting", !!approval);
  if (approval) approvalDescriptions.set(chat.button, approval);
  else approvalDescriptions.delete(chat.button);
  if (approval) {
    chat.button.title = approval + " (Ctrl+Alt+A)";
    chat.button.setAttribute("aria-keyshortcuts", "Control+Alt+A");
  } else {
    chat.button.removeAttribute("title");
    chat.button.removeAttribute("aria-keyshortcuts");
  }
  describe(chat.button);
}

export function renameDialog(dialog: HTMLDialogElement): (initial: string, save: (name: string) => void) => void {
  const form = dialog.querySelector("form");
  const title = dialog.querySelector("input");
  const cancel = dialog.querySelector<HTMLButtonElement>('button[type="button"]');
  const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!form || !title || !cancel || !submit) throw new Error("Missing rename controls");
  let commit: ((name: string) => void) | undefined;
  cancel.onclick = () => { dialog.close(); };
  dialog.onclose = () => { if (!dialog.open) commit = undefined; };
  title.oninput = () => { submit.disabled = !title.value.trim(); };
  form.onsubmit = event => {
    event.preventDefault();
    const name = title.value.trim();
    if (!name) return;
    commit?.(name);
    dialog.close();
  };
  return (initial, save) => {
    commit = save;
    title.value = initial;
    submit.disabled = false;
    dialog.showModal();
    title.select();
  };
}

// A section mirrors its own active chats, with approvals taking priority.
export function sectionActivity(): (chats: { button: HTMLButtonElement; approval: string | null }[]) => void {
  const indicators = new Map<Element, HTMLElement>();
  return chats => {
    const headings = new Map<Element, { approval: boolean; names: string[] }>();
    for (const { button, approval } of chats) {
      const list = button.closest("#pinned[hidden]") ?? button.closest(".project > ul, #pinned, #chats");
      const heading = list?.previousElementSibling;
      if (!heading) continue;
      const state = headings.get(heading) ?? { approval: false, names: [] };
      state.approval ||= !!approval;
      state.names.push(button.textContent + (button.title ? " · " + button.title : ""));
      headings.set(heading, state);
    }
    for (const [heading, indicator] of indicators) {
      if (!headings.has(heading)) {
        indicator.remove();
        indicators.delete(heading);
      }
    }
    for (const [heading, state] of headings) {
      let indicator = indicators.get(heading);
      if (!indicator) {
        indicator = document.createElement("span");
        indicator.className = "section-activity";
        indicator.setAttribute("role", "status");
        heading.append(indicator);
        indicators.set(heading, indicator);
      }
      const label = state.approval ? "Needs approval" : "Working";
      indicator.ariaLabel = label;
      indicator.textContent = state.approval ? label : "";
      indicator.title = state.names.join(" · ");
    }
  };
}

export function markUnread(button: HTMLButtonElement, unread: boolean, description = unread ? "Unread" : ""): void {
  if (button.classList.contains("unread") !== unread) button.classList.toggle("unread", unread);
  readDescriptions.set(button, description);
  describe(button);
}

export function syncSidebarRow(chat: Chat, running: boolean): void {
  const waiting = chat.button.classList.contains("waiting");
  const failed = !running && chat.lastOutcome === "Failed";
  chat.button.classList.toggle("running", running);
  if (failed) outcomeDescriptions.set(chat.button, "Failed");
  else outcomeDescriptions.delete(chat.button);
  describe(chat.button);
  const view = rowViews.get(chat.button);
  if (!view) return;
  view.status.textContent = waiting ? "Needs approval" : failed ? "Failed" : "";
  view.status.hidden = !waiting && !failed;
  view.status.dataset.state = waiting ? "waiting" : failed ? "failed" : "";
  view.sync();
}

export type ChatActions = {
  rename: () => void;
  remove: () => void;
  pinned: () => boolean;
  togglePin: () => void;
  unreadReason: () => string | null;
  markUnread: () => void;
  unreadAction: () => { label: string; run: () => void } | undefined;
  canCopy: () => boolean;
  copyMarkdown: () => void;
  saveMarkdown: () => void;
  archived: () => boolean;
  archiveReason: () => string | null;
  toggleArchive: () => void;
};

export function sidebarRow(button: HTMLButtonElement, actions: ChatActions): HTMLLIElement {
  const row = document.createElement("li");
  row.className = "chat-row";
  const controls = document.createElement("span");
  controls.className = "chat-actions";
  const pin = document.createElement("button");
  pin.type = "button";
  pin.className = "chat-pin";
  pin.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 3 6 0-1 7 4 4v2H6v-2l4-4-1-7Zm3 13v5"/></svg>';
  pin.onclick = () => { actions.togglePin(); sync(); };
  const options = document.createElement("button");
  options.type = "button";
  options.className = "options";
  options.setAttribute("aria-label", "Chat options");
  options.textContent = "•••";
  const archive = document.createElement("button");
  archive.type = "button";
  archive.className = "chat-archive";
  archive.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16v12H4zM3 4h18v4H3zm6 8h6"/></svg>';
  archive.onclick = () => {
    sync();
    if (!actions.archiveReason()) actions.toggleArchive();
  };
  const status = document.createElement("span");
  status.className = "chat-status";
  status.hidden = true;
  // The button's composed description exposes status without changing its title.
  status.setAttribute("aria-hidden", "true");
  function sync() {
    pin.ariaLabel = pin.title = actions.pinned() ? "Unpin chat" : "Pin chat";
    pin.setAttribute("aria-pressed", String(actions.pinned()));
    archive.ariaLabel = actions.archived() ? "Restore and open chat" : "Archive chat";
    const reason = actions.archiveReason();
    archive.ariaDisabled = String(!!reason);
    archive.ariaDescription = reason ?? "";
    archive.title = reason ?? archive.ariaLabel;
  }
  sync();
  rowViews.set(button, { status, sync });
  const menu = chatMenu(options, actions);
  button.oncontextmenu = event => {
    event.preventDefault();
    options.focus();
    menu.showPopover();
  };
  button.classList.add("chat");
  controls.append(pin, options, archive);
  row.append(button, controls, status, menu);
  return row;
}

export function chatMenu(options: HTMLButtonElement, actions: ChatActions): HTMLElement {
  let unreadAction: ReturnType<ChatActions["unreadAction"]>;
  return menuFor(options, "Chat options", [
    { label: "Rename", shortcut: "R", select: actions.rename },
    { label: () => actions.pinned() ? "Unpin" : "Pin", shortcut: "P", select: actions.togglePin },
    { label: () => actions.canCopy() ? "Copy as Markdown" : null, shortcut: "M", select: actions.copyMarkdown },
    { label: () => actions.canCopy() ? "Save loaded chat as Markdown…" : null, shortcut: "S", select: actions.saveMarkdown },
    {
      label: () => {
        unreadAction = actions.unreadAction();
        return unreadAction?.label ?? null;
      },
      shortcut: "U", disabled: actions.unreadReason, select: () => { unreadAction?.run(); },
    },
    {
      label: () => actions.archived() ? "Restore and open" : "Archive",
      shortcut: "A",
      disabled: actions.archiveReason,
      select: actions.toggleArchive,
    },
    { label: "Delete", shortcut: "Control+Shift+Delete", select: actions.remove, destructive: true },
  ]);
}

type ProjectMenuActions = {
  pin: ProjectPin;
  unread: () => ReadBatch;
  remove: () => void;
};

export function projectMenu(options: HTMLButtonElement, { pin, unread, remove }: ProjectMenuActions): HTMLElement {
  // A reply arriving after this menu opens still needs the user's attention.
  let targets: ReadBatch | undefined;
  const menu = menuFor(options, "Project options", [
    { label: () => pin.pinned() ? "Unpin project" : "Pin project", shortcut: "P", select: pin.toggle },
    {
      label() {
        targets = unread();
        return targets.count ? "Mark all as read" : null;
      },
      select() {
        targets?.run();
      },
    },
    { label: "Remove project", select: remove, destructive: true },
  ]);
  menu.addEventListener("toggle", event => {
    if (event.newState === "closed") targets = undefined;
  });
  return menu;
}

type Action = {
  label: string | (() => string | null);
  shortcut?: string;
  select: () => void;
  destructive?: boolean;
  disabled?: () => string | null;
};

function menuFor(options: HTMLButtonElement, label: string, actions: Action[]): HTMLElement {
  options.setAttribute("aria-haspopup", "menu");
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.popover = "auto";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", label);
  options.popoverTargetElement = menu;
  const items = actions.map(({ label, shortcut, select, destructive, disabled }) => {
    const action = document.createElement("button");
    action.type = "button";
    action.setAttribute("role", "menuitem");
    if (shortcut) action.setAttribute("aria-keyshortcuts", shortcut);
    if (destructive) action.className = "destructive";
    if (typeof label === "string") action.textContent = label;
    action.onclick = () => {
      const reason = disabled?.();
      if (reason) {
        action.ariaDisabled = "true";
        action.ariaDescription = action.title = reason;
        return;
      }
      menu.hidePopover();
      select();
    };
    menu.append(action);
    return action;
  });
  menu.onkeydown = event => {
    if (event.isComposing || event.altKey || event.metaKey || event.getModifierState("AltGraph")) return;
    const visible = items.filter(item => !item.hidden);
    if (event.ctrlKey && event.shiftKey && event.code === "Delete") {
      const remove = visible.find(item => item.getAttribute("aria-keyshortcuts") === "Control+Shift+Delete");
      if (remove) {
        event.preventDefault();
        if (!event.repeat) remove.click();
      }
      return;
    }
    if (event.ctrlKey) return;
    const shortcut = visible.find(item => item.getAttribute("aria-keyshortcuts") === event.key.toUpperCase());
    if (shortcut) {
      event.preventDefault();
      if (!event.repeat) shortcut.click();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const index = visible.findIndex(item => item === document.activeElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    visible[(index + delta + visible.length) % visible.length]?.focus();
  };
  // Resolve the menu and its initial focus before it accepts keyboard input.
  menu.onbeforetoggle = event => {
    if (event.newState !== "open") return;
    items.forEach((item, index) => {
      const reason = actions[index]?.disabled?.();
      item.ariaDisabled = String(!!reason);
      item.ariaDescription = item.title = reason ?? "";
      const label = actions[index]?.label;
      if (typeof label === "function") {
        const text = label();
        item.hidden = text === null;
        item.textContent = text;
      }
    });
    const first = items.find(item => !item.hidden);
    for (const item of items) item.autofocus = item === first;
  };
  menu.ontoggle = () => {
    if (!menu.matches(":popover-open")) return;
    const anchor = options.getBoundingClientRect();
    menu.style.left = Math.min(anchor.left, innerWidth - menu.offsetWidth - 8).toString() + "px";
    menu.style.top = Math.min(anchor.bottom, innerHeight - menu.offsetHeight - 8).toString() + "px";
  };
  return menu;
}

export function collapsible(heading: HTMLButtonElement, list: HTMLElement, onChange: () => void): () => void {
  heading.onclick = () => {
    list.hidden = !list.hidden;
    heading.setAttribute("aria-expanded", String(!list.hidden));
    onChange();
  };
  return () => {
    if (list.hidden) heading.click();
  };
}

// The two popovers form a single keyboard-navigable menu.
export function sidebarOptions(
  trigger: HTMLButtonElement,
  menu: HTMLElement,
  sections: HTMLElement,
  onChange: () => void,
): void {
  const show = menu.querySelector<HTMLButtonElement>('[role="menuitem"]');
  if (!show) throw new Error("Missing Show sections");
  const items = Array.from(sections.querySelectorAll("button"));
  show.autofocus = true;
  if (items[0]) items[0].autofocus = true;
  show.onpointerenter = event => {
    if (event.pointerType === "mouse") sections.showPopover();
  };
  show.onkeydown = event => {
    if (event.key !== "ArrowRight") return;
    event.preventDefault();
    sections.showPopover();
  };
  sections.onkeydown = event => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      sections.hidePopover();
      show.focus();
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const index = items.findIndex(item => item === document.activeElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    items[(index + delta + items.length) % items.length]?.focus();
  };
  const bindings = items.map(item => {
    const target = document.getElementById(item.getAttribute("aria-controls") ?? "");
    if (!target) throw new Error("Missing sidebar section");
    item.onclick = () => {
      target.hidden = !target.hidden;
      onChange();
      menu.hidePopover();
      trigger.focus();
    };
    return { item, target };
  });
  sections.onbeforetoggle = () => {
    for (const { item, target } of bindings) {
      item.setAttribute("aria-checked", String(!target.hidden));
    }
  };
}

// Use the same rows for the Alt hints and navigation, even when the
// sidebar itself is closed. Folded groups and paginated rows don't count.
function numberTargets(sidebar: HTMLElement): HTMLButtonElement[] {
  const buttons: HTMLButtonElement[] = [];
  for (const button of sidebar.querySelectorAll<HTMLButtonElement>(".chat")) {
    const hidden = button.closest("[hidden]");
    if (hidden && hidden !== sidebar) continue;
    buttons.push(button);
    if (buttons.length === 9) break;
  }
  return buttons;
}

export function chatNumbers(sidebar: HTMLElement): void {
  let delay: number | undefined;
  const hints: HTMLElement[] = [];
  const blocked = () => document.querySelector("dialog[open], :popover-open");
  function hide() {
    clearTimeout(delay);
    for (const hint of hints) hint.remove();
    hints.length = 0;
  }
  function show() {
    if (sidebar.hidden || blocked()) return;
    numberTargets(sidebar).forEach((button, index) => {
      const hint = document.createElement("kbd");
      hint.setAttribute("aria-hidden", "true");
      hint.textContent = "Alt+" + String(index + 1);
      button.after(hint);
      hints.push(hint);
    });
  }

  document.addEventListener("keydown", event => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing
      || event.defaultPrevented || event.getModifierState("AltGraph") || blocked()) {
      hide();
      return;
    }
    if (event.key === "Alt") {
      if (!event.repeat) {
        hide();
        delay = window.setTimeout(show, 500);
      }
      return;
    }
    // Leave Alt+numpad character entry to Windows.
    if (!/^Digit[1-9]$/.test(event.code)) {
      hide();
      return;
    }
    const button = numberTargets(sidebar)[Number(event.code.slice(-1)) - 1];
    if (!button) return;
    event.preventDefault();
    if (!event.repeat) button.click();
  });
  document.addEventListener("keyup", event => {
    if (!event.altKey || event.key === "Alt") hide();
  }, true);
  document.addEventListener("pointerdown", hide, true);
  window.addEventListener("blur", hide);
}
