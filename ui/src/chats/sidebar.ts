import type { ProjectPin } from "../files/projects";
import type { Chat } from "./chat";
import type { ReadBatch } from "./read-state";
const approvalDescriptions = new WeakMap<HTMLButtonElement, string>();
const readDescriptions = new WeakMap<HTMLButtonElement, string>();
function describe(button: HTMLButtonElement) {
  const text = [approvalDescriptions.get(button), readDescriptions.get(button)].filter(Boolean).join(" · ");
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
      if (!headings.has(heading)) { indicator.remove(); indicators.delete(heading); }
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
  const options = document.createElement("button");
  options.type = "button";
  options.className = "options";
  options.setAttribute("aria-label", "Chat options");
  options.textContent = "•••";
  const menu = chatMenu(options, actions);
  button.oncontextmenu = event => {
    event.preventDefault();
    options.focus();
    menu.showPopover();
  };
  button.classList.add("chat");
  row.append(button, options, menu);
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
    { label: () => actions.archived() ? "Restore and open" : "Archive", shortcut: "A", disabled: actions.archiveReason, select: actions.toggleArchive },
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

type Action = { label: string | (() => string | null); shortcut?: string; select: () => void; destructive?: boolean; disabled?: () => string | null };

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
      if (reason) { action.ariaDisabled = "true"; action.ariaDescription = action.title = reason; return; }
      menu.hidePopover();
      select();
    };
    menu.append(action);
    return action;
  });
  menu.onkeydown = event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const visible = items.filter(item => !item.hidden);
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
