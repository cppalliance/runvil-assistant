import type { WindowZoom } from "./window-zoom";

type Item = { label: string; keys?: string; run?: () => void };

type Section = { label: string; items: () => Item[] };

// Menus need their rendered size to stay inside small windows. Keyboard
// actions start below the focused control. Pointer actions use the click.
export function showContextMenu(menu: HTMLElement, anchor: MouseEvent | DOMRect): void {
  menu.showPopover();
  const fit = (value: number, max: number) => Math.max(8, Math.min(value, max - 8)).toString() + "px";
  menu.style.left = fit(anchor instanceof MouseEvent ? anchor.clientX : anchor.left, innerWidth - menu.offsetWidth);
  menu.style.top = fit(anchor instanceof MouseEvent ? anchor.clientY : anchor.bottom, innerHeight - menu.offsetHeight);
}

export function menuNavigation(menu: HTMLElement, actions: HTMLButtonElement[]): void {
  menu.onkeydown = event => {
    if (event.key === "Tab") menu.hidePopover();
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const items = actions.filter(item => !item.hidden && !item.disabled);
    const index = items.findIndex(item => item === document.activeElement);
    const step = event.key === "ArrowUp" ? -1 : 1;
    items[(index + step + items.length) % items.length]?.focus();
  };
}

type PasteTarget = {
  chatId: () => string | undefined;
  attachPaste: (text: string) => boolean;
  undoQueuedEdit: () => boolean;
};

function editing(editor: HTMLTextAreaElement, notice: HTMLElement, target: PasteTarget): Item[] {
  // WebView2's native editing operations preserve its undo history.
  const apply = (operation: string, value?: string) => {
    editor.focus();
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- No replacement yet for undoable native text edits.
    document.execCommand(operation, false, value);
  };
  let request = 0;
  let timer: number | undefined;
  const paste = async () => {
    clearTimeout(timer);
    notice.textContent = "";
    editor.focus();
    const attempt = ++request;
    const chat = target.chatId();
    const { value, selectionStart, selectionEnd } = editor;
    // Permission prompts can outlive a chat switch, even to an identical draft.
    const current = () => attempt === request && chat === target.chatId()
      && document.activeElement === editor && value === editor.value
      && selectionStart === editor.selectionStart && selectionEnd === editor.selectionEnd;
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      if (!current()) return;
      notice.textContent = "Use Ctrl+V to paste into the message.";
      timer = window.setTimeout(() => { notice.textContent = ""; }, 4000);
      return;
    }
    if (current() && text && !target.attachPaste(text)) apply("insertText", text);
  };
  return [
    { label: "Undo", keys: "Ctrl+Z", run: () => { if (!target.undoQueuedEdit()) apply("undo"); } },
    { label: "Redo", keys: "Ctrl+Y", run: () => { apply("redo"); } },
    { label: "Cut", keys: "Ctrl+X", run: () => { apply("cut"); } },
    { label: "Copy", keys: "Ctrl+C", run: () => {
      if (window.getSelection()?.toString()) {
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- Keep the browser selection's formatting.
        document.execCommand("copy");
      } else apply("copy");
    } },
    { label: "Paste", keys: "Ctrl+V", run: () => { void paste(); } },
    { label: "Delete", keys: "Del", run: () => { apply("delete"); } },
    { label: "Select All", keys: "Ctrl+A", run: () => { editor.focus(); editor.select(); } },
  ];
}

export function desktopMenus(
  host: HTMLElement,
  editor: HTMLTextAreaElement,
  help: HTMLDialogElement,
  notice: HTMLElement,
  actions: PasteTarget & {
    openFolder: () => void;
    create: () => void;
    search: () => void;
    searchFiles: () => void;
    find: () => void;
    sidebar: () => void;
    toggleTheme: () => void;
    settings: () => void;
    commands: () => void;
    zoom: WindowZoom;
  },
): void {
  const root = document.documentElement;
  const shortcuts = () => { help.showModal(); };
  const editItems = editing(editor, notice, actions);
  const sections: Section[] = [
    { label: "File", items: () => [
      { label: "New chat", keys: "Ctrl+N", run: actions.create },
      { label: "Search project files", keys: "Ctrl+P", run: actions.searchFiles },
      { label: "Open Folder…", keys: "Ctrl+O", run: actions.openFolder },
      { label: "Settings…", keys: "Ctrl+,", run: actions.settings },
    ] },
    { label: "Edit", items: () => [
      ...editItems,
      { label: "Find", keys: "Ctrl+F", run: actions.find },
    ] },
    { label: "View", items: () => [
      { label: "Command palette…", keys: "Ctrl+Shift+P", run: actions.commands },
      { label: "Toggle sidebar", keys: "Ctrl+B", run: actions.sidebar },
      { label: "Search chats", keys: "Ctrl+K", run: actions.search },
      { label: "Window zoom: " + (actions.zoom.percent === null ? "unavailable" : String(actions.zoom.percent) + "%") },
      { label: "Zoom in", keys: "Ctrl++", run: actions.zoom.canIncrease ? () => { actions.zoom.step(1); } : undefined },
      { label: "Zoom out", keys: "Ctrl+-", run: actions.zoom.canDecrease ? () => { actions.zoom.step(-1); } : undefined },
      { label: "Reset zoom", keys: "Ctrl+0", run: actions.zoom.reset },
      {
        label: root.dataset.theme === "light" ? "Dark theme" : "Light theme",
        run: actions.toggleTheme,
      },
    ] },
    { label: "Help", items: () => [
      { label: "Keyboard Shortcuts", keys: "Ctrl+/", run: shortcuts },
    ] },
  ];
  const popup = document.createElement("div");
  popup.className = "app-menu";
  popup.setAttribute("role", "menu");
  popup.popover = "auto";
  let current = -1;
  const triggers = sections.map(({ label }, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-keyshortcuts", "Alt+" + label.charAt(0));
    button.onpointerdown = event => { event.preventDefault(); };
    button.onclick = () => {
      if (index === current && popup.matches(":popover-open")) popup.hidePopover();
      else open(index);
    };
    button.onpointerenter = () => {
      if (index !== current && popup.matches(":popover-open")) open(index);
    };
    button.onkeydown = event => {
      if (event.key !== "ArrowDown") return;
      event.preventDefault();
      open(index);
    };
    host.append(button);
    return button;
  });
  host.after(popup);
  actions.zoom.onChange(() => {
    if (sections[current]?.label !== "View" || !popup.matches(":popover-open")) return;
    const items = popup.querySelectorAll<HTMLButtonElement>("button");
    sections[current]?.items().forEach((action, index) => {
      const item = items[index];
      if (!item) return;
      item.disabled = !action.run;
      item.setAttribute("aria-label", action.label);
      if (!action.keys) item.textContent = action.label;
      item.onclick = () => {
        popup.hidePopover();
        action.run?.();
      };
    });
  });
  function open(index: number) {
    const section = sections[index];
    const trigger = triggers[index];
    if (!section || !trigger) return;
    current = index;
    triggers.forEach(button => { button.setAttribute("aria-expanded", String(button === trigger)); });
    popup.setAttribute("aria-label", section.label);
    popup.replaceChildren(...section.items().map(action => {
      const item = document.createElement("button");
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.setAttribute("aria-label", action.label);
      item.textContent = action.label;
      item.disabled = !action.run;
      if (action.keys) {
        const hint = document.createElement("kbd");
        hint.textContent = action.keys;
        item.append(hint);
      }
      item.onclick = () => {
        popup.hidePopover();
        action.run?.();
      };
      return item;
    }));
    if (!popup.matches(":popover-open")) popup.showPopover();
    const anchor = trigger.getBoundingClientRect();
    popup.style.left = Math.min(anchor.left, innerWidth - popup.offsetWidth - 8).toString() + "px";
    popup.style.top = anchor.bottom.toString() + "px";
    popup.querySelector("button")?.focus();
  }
  popup.ontoggle = () => {
    if (popup.matches(":popover-open")) return;
    triggers[current]?.setAttribute("aria-expanded", "false");
    current = -1;
  };
  popup.onkeydown = event => {
    const items = Array.from(popup.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    const index = items.findIndex(item => item === document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = index + (event.key === "ArrowUp" ? -1 : 1);
      items[(next + items.length) % items.length]?.focus();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      open((current + (event.key === "ArrowLeft" ? -1 : 1) + sections.length) % sections.length);
    } else if (event.key === "Tab") popup.hidePopover();
  };
  document.addEventListener("keydown", event => {
    if (event.isComposing || event.repeat || document.querySelector("dialog[open]")) return;
    if (event.altKey && !event.ctrlKey && !event.shiftKey) {
      const index = sections.findIndex(section => "Key" + section.label.charAt(0) === event.code);
      if (index < 0) return;
      event.preventDefault();
      open(index);
    } else if (event.ctrlKey && event.code === "Slash") {
      event.preventDefault();
      if (popup.matches(":popover-open")) popup.hidePopover();
      shortcuts();
    }
  });
}
