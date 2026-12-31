// Scope: Validated HTTP/HTTPS external link elements, delegated browser opening via Tauri opener, link context menu, and failure notice.
// Excludes: Markdown link parsing (transcript/markdown.ts) and clipboard implementation (clipboard.ts).
import { invoke } from "@tauri-apps/api/core";
import { menuNavigation, showContextMenu } from "./menus";

// Destinations are user-activated browser URLs, never app navigation or files.
export function webDestination(value: string): string | undefined {
  if (value.length > 8192 || /[\p{Cc}\p{Cf}]/u.test(value) || !/^https?:\/\//iu.test(value)) return;
  try {
    const url = new URL(value);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname || url.username || url.password) {
      return;
    }
    return url.href;
  } catch {
    return;
  }
}

export function webLink(destination: string): HTMLAnchorElement | undefined {
  const url = webDestination(destination);
  if (!url) return;
  const button = document.createElement("a");
  button.tabIndex = 0;
  button.role = "link";
  button.className = "web-link";
  button.dataset.url = url;
  button.title = "Open in browser: " + url;
  return button;
}

// One delegated owner handles live and restored answers. Dismissing on chat
// changes invalidates late failures without altering the draft or tool decisions.
export function webLinks(root: HTMLElement, copyLink: (url: string) => Promise<void>): () => void {
  const menu = document.createElement("div");
  menu.className = "chat-menu";
  menu.role = "menu";
  menu.ariaLabel = "Link actions";
  menu.popover = "auto";
  const notice = document.createElement("aside");
  notice.className = "web-link-notice";
  notice.role = "alert";
  notice.hidden = true;
  const message = document.createElement("p");
  message.textContent = "Couldn’t open the link in your browser. Try again or copy its address.";
  const inFlight = new WeakSet<HTMLAnchorElement>();
  let owner: HTMLAnchorElement | undefined;
  let failed: HTMLAnchorElement | undefined;
  let generation = 0;
  let pointer: { link: HTMLAnchorElement; id: number; x: number; y: number; moved: boolean } | undefined;

  function endPointer() {
    if (pointer) pointer.link.tabIndex = 0;
    pointer = undefined;
  }

  function destination(button: HTMLAnchorElement | undefined) {
    return button?.isConnected && root.contains(button)
      ? webDestination(button.dataset.url ?? "")
      : undefined;
  }
  function dismiss() {
    endPointer();
    generation++;
    owner = failed = undefined;
    notice.hidden = true;
    if (menu.matches(":popover-open")) menu.hidePopover();
  }
  async function open(button: HTMLAnchorElement) {
    const url = destination(button);
    if (!url || inFlight.has(button)) return;
    dismiss();
    const attempt = generation;
    inFlight.add(button);
    button.setAttribute("aria-busy", "true");
    try {
      await invoke("plugin:opener|open_url", { url });
    } catch {
      if (generation === attempt && destination(button) === url) {
        failed = button;
        notice.hidden = false;
      }
    } finally {
      inFlight.delete(button);
      button.removeAttribute("aria-busy");
    }
  }
  function action(label: string, run: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = run;
    return button;
  }
  const retry = action("Retry opening link", () => {
    if (failed) void open(failed);
  });
  const copyFailed = action("Copy link", () => {
    const url = destination(failed);
    if (url) void copyLink(url);
  });
  notice.append(message, retry, copyFailed, action("Dismiss", dismiss));
  const openItem = action("Open in browser", () => {
    const button = owner;
    menu.hidePopover();
    if (button) void open(button);
  });
  const copyItem = action("Copy link", () => {
    const url = destination(owner);
    menu.hidePopover();
    if (url) void copyLink(url);
  });
  openItem.role = copyItem.role = "menuitem";
  openItem.autofocus = true;
  menu.append(openItem, copyItem);
  menuNavigation(menu, [openItem, copyItem]);
  menu.onbeforetoggle = event => {
    if (event.newState === "closed") owner = undefined;
  };
  document.body.append(menu, notice);

  function target(event: Event) {
    const button = event.target instanceof Element ? event.target.closest("a.web-link") : null;
    return button instanceof HTMLAnchorElement && destination(button) ? button : undefined;
  }
  function context(event: MouseEvent | KeyboardEvent) {
    const button = target(event);
    if (!button || event.defaultPrevented) return;
    event.preventDefault();
    dismiss();
    button.focus({ preventScroll: true });
    owner = button;
    showContextMenu(menu, event instanceof MouseEvent ? event : button.getBoundingClientRect());
  }
  document.addEventListener("pointerdown", event => {
    endPointer();
    const link = target(event);
    if (!link || event.defaultPrevented || event.button !== 0) return;
    pointer = { link, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    // Chromium suppresses text selection inside focusable inert anchors. Keep
    // keyboard access, but let a pointer gesture select the ordinary label.
    link.removeAttribute("tabindex");
  });
  document.addEventListener("pointermove", event => {
    if (pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 5) {
      pointer.moved = true;
    }
  });
  document.addEventListener("pointerup", event => {
    if (pointer?.id !== event.pointerId) return;
    pointer.link.tabIndex = 0;
    if (target(event) !== pointer.link) endPointer();
  });
  document.addEventListener("pointercancel", event => {
    if (pointer?.id === event.pointerId) endPointer();
  });
  window.addEventListener("blur", endPointer);
  root.addEventListener("click", event => {
    const button = target(event);
    const dragged = pointer && pointer.link === button && pointer.moved;
    endPointer();
    if (
      !button
      || event.defaultPrevented
      || event.button !== 0
      || event.ctrlKey
      || event.altKey
      || event.metaKey
      || event.shiftKey
    ) {
      return;
    }
    event.preventDefault();
    if (dragged) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) {
      for (let index = 0; index < selection.rangeCount; index++) {
        if (selection.getRangeAt(index).intersectsNode(button)) return;
      }
    }
    button.focus({ preventScroll: true });
    void open(button);
  });
  root.addEventListener("contextmenu", context);
  root.addEventListener("keydown", event => {
    const button = target(event);
    if (!button || event.defaultPrevented) return;
    if (event.key === "Enter") {
      event.preventDefault();
      const plainEnter = !event.repeat
        && !event.isComposing
        && !event.ctrlKey
        && !event.altKey
        && !event.metaKey
        && !event.shiftKey;
      if (plainEnter) void open(button);
      return;
    }
    const menuShortcut = !event.isComposing
      && !event.ctrlKey
      && !event.altKey
      && !event.metaKey
      && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"));
    if (menuShortcut) context(event);
  });
  return dismiss;
}
