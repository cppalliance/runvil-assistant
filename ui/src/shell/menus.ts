// Scope: Desktop menu bar, menu popup keyboard/focus lifecycle, Edit text commands, and shared context-menu positioning/navigation.
// Excludes: Global shortcut dispatch (shortcuts.ts), command palette (command-palette.ts), and feature context-menu item lists.
import type { ToastHandle, Toasts } from "./toasts";
import type { WindowFullscreen } from "./window-fullscreen";
import type { WindowZoom } from "./window-zoom";
import type { DuplicateDraftAction } from "../chats/duplicate-draft";
import type { GoToTurnAction } from "../transcript/go-to-turn";
import type { BookmarkedTurnsAction } from "../transcript/turn-bookmarks";

export type EditItem = {
  label: string;
  keys: string;
  run: (() => void) | undefined;
};

type TextField = HTMLInputElement | HTMLTextAreaElement;

type PasteTarget = {
  chatId: () => string | undefined;
  attachPaste: (text: string) => boolean;
  undoQueuedEdit: () => boolean;
};

type Item = { id?: string; label: string; keys?: string; run?: () => void };

type Section = { label: string; items: () => Item[] };

function textField(origin: HTMLElement | undefined): TextField | undefined {
  if (
    (origin instanceof HTMLInputElement || origin instanceof HTMLTextAreaElement)
    && origin.selectionStart !== null
    && origin.selectionEnd !== null
  ) {
    return origin;
  }
  return undefined;
}

function usableField(field: TextField): boolean {
  return field.isConnected && field.checkVisibility() && !field.disabled && !field.closest("[inert], :disabled");
}

// The menu owns its opening focus. Editing consumes that exact field rather
// than treating another control's selection as an instruction to edit a draft.
// Native operations keep each input's input events and browser undo behavior.
export function editMenu(
  editor: HTMLTextAreaElement,
  toasts: Toasts,
  composer: PasteTarget,
  origin: () => HTMLElement | undefined,
): () => EditItem[] {
  let request = 0;
  let notice: ToastHandle | undefined;
  const apply = (field: TextField, operation: string, value?: string) => {
    if (!usableField(field) || (field.readOnly && operation !== "copy")) return;
    field.focus({ preventScroll: true });
    // Preserve native text editing and undo history.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    document.execCommand(operation, false, value);
  };
  async function paste(field: TextField) {
    if (!usableField(field) || field.readOnly) return;
    notice?.dismiss();
    notice = undefined;
    field.focus({ preventScroll: true });
    const attempt = ++request;
    const chat = composer.chatId();
    const { value, selectionStart, selectionEnd } = field;
    // Clipboard permission can outlive this field, selection, or chat. A stale
    // result must never become a paste into whichever control is focused later.
    const current = () =>
      attempt === request
      && chat === composer.chatId()
      && usableField(field)
      && !field.readOnly
      && document.activeElement === field
      && value === field.value
      && selectionStart === field.selectionStart
      && selectionEnd === field.selectionEnd;
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      if (!current()) return;
      notice = toasts.show({ message: field === editor
        ? "Use Ctrl+V to paste into the message."
        : "Use Ctrl+V to paste into the selected field." });
      return;
    }
    if (!current() || !text) return;
    if (field !== editor || !composer.attachPaste(text)) apply(field, "insertText", text);
  }

  return () => {
    const field = textField(origin());
    const available = !!field && usableField(field);
    const writable = available && !field.readOnly;
    const selected = available && field.selectionStart !== field.selectionEnd;
    const documentSelection = !field && !!window.getSelection()?.toString();
    return [
      {
        label: "Undo",
        keys: "Ctrl+Z",
        run: writable
          ? () => {
              if (!usableField(field) || field.readOnly) return;
              field.focus({ preventScroll: true });
              if (field !== editor || !composer.undoQueuedEdit()) apply(field, "undo");
            }
          : undefined,
      },
      {
        label: "Redo",
        keys: "Ctrl+Y",
        run: writable ? () => { apply(field, "redo"); } : undefined,
      },
      {
        label: "Cut",
        keys: "Ctrl+X",
        run: writable && selected ? () => { apply(field, "cut"); } : undefined,
      },
      {
        label: "Copy",
        keys: "Ctrl+C",
        run: selected
          ? () => { apply(field, "copy"); }
          : documentSelection
            ? () => {
                if (!window.getSelection()?.toString()) return;
                // Retain the document selection's formatting.
                // eslint-disable-next-line @typescript-eslint/no-deprecated
                document.execCommand("copy");
              }
            : undefined,
      },
      {
        label: "Paste",
        keys: "Ctrl+V",
        run: writable ? () => { void paste(field); } : undefined,
      },
      {
        label: "Delete",
        keys: "Del",
        run: writable ? () => { apply(field, "delete"); } : undefined,
      },
      {
        label: "Select All",
        keys: "Ctrl+A",
        run: available
          ? () => {
              if (!usableField(field)) return;
              field.focus({ preventScroll: true });
              field.select();
            }
          : undefined,
      },
    ];
  };
}

// Menus need their rendered size to stay inside small windows. Keyboard
// actions start below the focused control. Pointer actions use the click.
export function showContextMenu(menu: HTMLElement, anchor: MouseEvent | DOMRect): void {
  menu.showPopover();
  const fit = (value: number, max: number) => Math.max(8, Math.min(value, max - 8)).toString() + "px";
  const anchorX = anchor instanceof MouseEvent ? anchor.clientX : anchor.left;
  const anchorY = anchor instanceof MouseEvent ? anchor.clientY : anchor.bottom;
  menu.style.left = fit(anchorX, innerWidth - menu.offsetWidth);
  menu.style.top = fit(anchorY, innerHeight - menu.offsetHeight);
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

export function desktopMenus(
  host: HTMLElement,
  editor: HTMLTextAreaElement,
  showKeyboardHelp: () => void,
  toasts: Toasts,
  actions: PasteTarget & {
    duplicateDraft: () => DuplicateDraftAction | undefined;
    openFolder: () => void;
    canOpenFolder: () => boolean;
    files: () => void;
    fullView: () => void;
    activity: () => void;
    create: () => void;
    search: () => void;
    searchFiles: () => void;
    find: () => void;
    goToTurn: () => GoToTurnAction | undefined;
    bookmarkedTurns: () => BookmarkedTurnsAction | undefined;
    sidebar: () => void;
    toggleTheme: () => void;
    settings: () => void;
    about: () => void;
    commands: () => void;
    zoom: WindowZoom;
    fullscreen: WindowFullscreen;
    quit?: (() => void) | undefined;
  },
): void {
  const root = document.documentElement;
  let origin: HTMLElement | undefined;
  const editItems = editMenu(editor, toasts, actions, () => origin);
  const sections: Section[] = [
    {
      label: "File",
      items: () => {
        const duplicate = actions.duplicateDraft();
        return [
          { label: "New chat", keys: "Ctrl+N", run: actions.create },
          {
            id: "duplicate:" + (duplicate?.id ?? "unavailable"),
            label: "Duplicate unsent draft",
            run: duplicate?.run,
          },
          { label: "Search project files", keys: "Ctrl+P", run: actions.searchFiles },
          {
            label: "Open Folder…",
            keys: "Ctrl+O",
            run: actions.canOpenFolder() ? actions.openFolder : undefined,
          },
          { label: "Settings…", keys: "Ctrl+,", run: actions.settings },
          ...(actions.quit
            ? [{ label: "Quit Runvil Assistant", keys: "Ctrl+Q", run: actions.quit }]
            : []),
        ];
      },
    },
    {
      label: "Edit",
      items: () => [
        ...editItems(),
        { label: "Find", keys: "Ctrl+F", run: actions.find },
      ],
    },
    {
      label: "View",
      items: () => {
        const goToTurn = actions.goToTurn();
        const bookmarks = actions.bookmarkedTurns();
        const fullscreenLabel = actions.fullscreen.active === null
          ? "Toggle full screen"
          : actions.fullscreen.active
            ? "Exit full screen"
            : "Enter full screen";
        const zoomStatus = actions.zoom.percent === null
          ? "unavailable"
          : String(actions.zoom.percent) + "%";
        return [
          { label: "Command palette…", keys: "Ctrl+Shift+P", run: actions.commands },
          { label: "Toggle sidebar", keys: "Ctrl+B", run: actions.sidebar },
          { label: "Search chats", keys: "Ctrl+K", run: actions.search },
          {
            id: "go-to-turn:" + (goToTurn?.id ?? "unavailable"),
            label: "Go to turn…",
            run: goToTurn?.run,
          },
          {
            id: "bookmarked-turns:" + (bookmarks?.id ?? "unavailable"),
            label: "Bookmarked turns…",
            run: bookmarks?.run,
          },
          { label: "Files", keys: "Ctrl+Alt+B", run: actions.files },
          { label: "Files full view", keys: "Ctrl+Shift+F", run: actions.fullView },
          { label: "Activity", keys: "Ctrl+Alt+U", run: actions.activity },
          {
            id: "fullscreen",
            label: fullscreenLabel,
            keys: "F11",
            run: actions.fullscreen.available ? actions.fullscreen.toggle : undefined,
          },
          { label: "Window zoom: " + zoomStatus },
          {
            label: "Zoom in",
            keys: "Ctrl+=",
            run: actions.zoom.canIncrease ? () => { actions.zoom.step(1); } : undefined,
          },
          {
            label: "Zoom out",
            keys: "Ctrl+-",
            run: actions.zoom.canDecrease ? () => { actions.zoom.step(-1); } : undefined,
          },
          { label: "Reset zoom", keys: "Ctrl+0", run: actions.zoom.reset },
          {
            id: "theme",
            label: root.dataset.theme === "light" ? "Dark theme" : "Light theme",
            run: actions.toggleTheme,
          },
        ];
      },
    },
    {
      label: "Help",
      items: () => [
        { label: "Keyboard Shortcuts", keys: "Ctrl+/", run: showKeyboardHelp },
        { label: "About Runvil Assistant", run: actions.about },
      ],
    },
  ];
  const popup = document.createElement("div");
  popup.className = "app-menu";
  popup.setAttribute("role", "menu");
  popup.popover = "auto";
  let current = -1;
  let handoffEnter = false;
  const key = (item: Item) => item.id ?? item.label;
  const usable = (item: HTMLElement | undefined) =>
    item?.isConnected && item.checkVisibility() && !item.closest("[inert], :disabled");
  function restore() {
    const target = usable(origin) ? origin : usable(editor) ? editor : triggers[current];
    target?.focus({ preventScroll: true });
  }
  function dismiss() {
    popup.hidePopover();
    restore();
  }
  popup.onbeforetoggle = event => {
    if (event.newState === "closed" && popup.contains(document.activeElement)) restore();
  };
  const triggers = sections.map(({ label }, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-keyshortcuts", "Alt+" + label.charAt(0));
    let pointerClose = false;
    button.onpointerdown = event => {
      // Auto-popover light dismissal can run before the following click.
      pointerClose = index === current && popup.matches(":popover-open");
      event.preventDefault();
    };
    button.onpointercancel = () => {
      pointerClose = false;
    };
    button.onclick = event => {
      const close = (event.detail > 0 && pointerClose) || (index === current && popup.matches(":popover-open"));
      pointerClose = false;
      if (close) dismiss();
      else open(index);
    };
    button.onpointerenter = () => {
      if (index !== current && popup.matches(":popover-open")) open(index);
    };
    button.onkeydown = event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      open(index);
      if (event.key === "ArrowUp") enabled().at(-1)?.focus();
    };
    host.append(button);
    return button;
  });
  host.after(popup);
  const enabled = () => Array.from(popup.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
  const refreshView = () => {
    if (sections[current]?.label !== "View" || !popup.matches(":popover-open")) return;
    const focused = document.activeElement instanceof HTMLElement
      ? document.activeElement.dataset.command
      : undefined;
    open(current);
    enabled().find(item => item.dataset.command === focused)?.focus();
  };
  actions.zoom.onChange(refreshView);
  actions.fullscreen.onChange(refreshView);
  function open(index: number) {
    const section = sections[index];
    const trigger = triggers[index];
    if (!section || !trigger || document.querySelector("dialog[open]")) return;
    if (!popup.matches(":popover-open")) {
      origin = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    }
    current = index;
    triggers.forEach(button => {
      button.setAttribute("aria-expanded", String(button === trigger));
    });
    popup.setAttribute("aria-label", section.label);
    popup.replaceChildren(...section.items().map(action => {
      const item = document.createElement("button");
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.setAttribute("aria-label", action.label);
      item.dataset.command = key(action);
      item.textContent = action.label;
      item.disabled = !action.run;
      if (action.keys) {
        const hint = document.createElement("kbd");
        hint.textContent = action.keys;
        item.append(hint);
      }
      item.onclick = () => {
        const run = section.items().find(candidate => key(candidate) === key(action))?.run;
        dismiss();
        run?.();
      };
      return item;
    }));
    const anchor = trigger.getBoundingClientRect();
    popup.style.setProperty("--menu-top", anchor.bottom.toString() + "px");
    if (!popup.matches(":popover-open")) popup.showPopover();
    const clampedLeft = Math.max(8, Math.min(anchor.left, innerWidth - popup.offsetWidth - 8));
    popup.style.left = clampedLeft.toString() + "px";
    popup.style.top = anchor.bottom.toString() + "px";
    enabled()[0]?.focus();
  }
  popup.ontoggle = () => {
    if (popup.matches(":popover-open")) return;
    triggers.forEach(button => {
      button.setAttribute("aria-expanded", "false");
    });
    current = -1;
  };
  popup.onkeydown = event => {
    if (event.isComposing || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    const items = enabled();
    const index = items.findIndex(item => item === document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = index + (event.key === "ArrowUp" ? -1 : 1);
      items[(next + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      open((current + delta + sections.length) % sections.length);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (event.repeat) return;
      handoffEnter = event.key === "Enter";
      items[index]?.click();
    } else if (event.key === "Tab") {
      popup.hidePopover();
    }
  };
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) {
      handoffEnter = false;
    } else if (handoffEnter && !popup.matches(":popover-open")) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => {
    if (event.key === "Enter") handoffEnter = false;
  }, true);
  document.addEventListener("keydown", event => {
    if (
      event.defaultPrevented
      || event.isComposing
      || event.repeat
      || event.getModifierState("AltGraph")
      || document.querySelector("dialog[open]")
    ) {
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const index = sections.findIndex(section => "Key" + section.label.charAt(0) === event.code);
      if (index < 0) return;
      event.preventDefault();
      open(index);
    } else if (event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && event.code === "Slash") {
      event.preventDefault();
      if (popup.matches(":popover-open")) dismiss();
      showKeyboardHelp();
    }
  });
}
