import type { ProjectPin } from "./projects";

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

// The pending chat can move between lists while a turn is running.
// Its own list heading is the only one that should mirror its activity.
export function sectionActivity(): (chat: HTMLButtonElement | undefined, approval: string | null) => void {
  const indicator = document.createElement("span");
  indicator.className = "section-activity";
  indicator.setAttribute("role", "status");
  return (chat, approval) => {
    const list = chat?.closest("#pinned[hidden]") ?? chat?.closest(".project > ul, #pinned, #chats");
    const heading = list?.previousElementSibling;
    if (!heading) {
      indicator.remove();
      return;
    }
    if (indicator.parentElement !== heading) heading.append(indicator);
    const label = approval ? "Needs approval" : "Working";
    if (indicator.ariaLabel !== label) {
      indicator.ariaLabel = label;
      indicator.textContent = approval ? label : "";
    }
    indicator.title = chat?.title || label;
  };
}

export function markUnread(button: HTMLButtonElement, unread: boolean): void {
  if (button.classList.contains("unread") === unread) return;
  button.classList.toggle("unread", unread);
  if (unread) button.setAttribute("aria-description", "Unread");
  else button.removeAttribute("aria-description");
}

export type ChatActions = {
  rename: () => void;
  remove: () => void;
  pinned: () => boolean;
  togglePin: () => void;
  unread: () => boolean | undefined;
  toggleUnread: () => void;
  canCopy: () => boolean;
  copyMarkdown: () => void;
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
  return menuFor(options, "Chat options", [
    { label: "Rename", shortcut: "R", select: actions.rename },
    { label: () => actions.pinned() ? "Unpin" : "Pin", shortcut: "P", select: actions.togglePin },
    { label: () => actions.canCopy() ? "Copy as Markdown" : null, shortcut: "M", select: actions.copyMarkdown },
    {
      label: () => {
        const unread = actions.unread();
        if (unread === undefined) return null;
        return unread ? "Mark as read" : "Mark as unread";
      },
      shortcut: "U", select: actions.toggleUnread,
    },
    { label: "Delete", shortcut: "Control+Shift+Delete", select: actions.remove, destructive: true },
  ]);
}

type ProjectMenuActions = {
  pin: ProjectPin;
  unread: () => HTMLButtonElement[];
  remove: () => void;
};

export function projectMenu(options: HTMLButtonElement, { pin, unread, remove }: ProjectMenuActions): HTMLElement {
  // A reply arriving after this menu opens still needs the user's attention.
  let targets: HTMLButtonElement[] = [];
  const menu = menuFor(options, "Project options", [
    { label: () => pin.pinned() ? "Unpin project" : "Pin project", shortcut: "P", select: pin.toggle },
    {
      label() {
        targets = unread();
        return targets.length ? "Mark all as read" : null;
      },
      select() {
        for (const button of targets) markUnread(button, false);
      },
    },
    { label: "Remove project", select: remove, destructive: true },
  ]);
  menu.addEventListener("toggle", event => {
    if (event.newState === "closed") targets = [];
  });
  return menu;
}

type Action = { label: string | (() => string | null); shortcut?: string; select: () => void; destructive?: boolean };

function menuFor(options: HTMLButtonElement, label: string, actions: Action[]): HTMLElement {
  options.setAttribute("aria-haspopup", "menu");
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.popover = "auto";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", label);
  options.popoverTargetElement = menu;
  const items = actions.map(({ label, shortcut, select, destructive }) => {
    const action = document.createElement("button");
    action.type = "button";
    action.setAttribute("role", "menuitem");
    if (shortcut) action.setAttribute("aria-keyshortcuts", shortcut);
    if (destructive) action.className = "destructive";
    if (typeof label === "string") action.textContent = label;
    action.onclick = () => {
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
