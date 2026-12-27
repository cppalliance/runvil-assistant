import { copyNotice } from "./clipboard";
import type { findInView } from "./find";
import { renderMarkdown } from "./markdown";

// A text attachment always opens the exact snapshot shown on its chip.
// Never resolve the provider-facing path against the local machine.
type Snapshot = { name: string; text: string };
type ViewerChat = { richPreview?: boolean };
type CurrentChat = () => ViewerChat | undefined;
const snapshots = new WeakMap<HTMLButtonElement, Snapshot>();

export function openFileButton(file: Snapshot): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "open-file";
  button.title = "Open file";
  button.textContent = file.name;
  button.setAttribute("aria-label", "Open file " + file.name);
  button.setAttribute("aria-controls", "file-viewer");
  button.setAttribute("aria-expanded", "false");
  snapshots.set(button, file);
  return button;
}

export function fileViewer(
  panel: HTMLElement, chat: CurrentChat, find: Pick<ReturnType<typeof findInView>, "inFile" | "releaseFile">,
  clearSelection: () => void,
): {
  sync: () => void;
  searchTarget: () => HTMLElement | undefined;
  revealChat: () => void;
  toggle: () => boolean;
  reopen: () => void;
} {
  const title = panel.querySelector("h2");
  const close = panel.querySelector<HTMLButtonElement>(".close");
  const source = panel.querySelector<HTMLPreElement>(".file-source");
  const preview = panel.querySelector<HTMLElement>(".file-preview");
  const main = document.querySelector("main");
  const sidebar = document.getElementById("sidebar");
  const trigger = document.getElementById("toggle-panel");
  if (!title || !close || !source || !preview || !main || !sidebar || !trigger) throw new Error("Missing file viewer");
  const clearView = () => {
    find.releaseFile();
    clearSelection();
  };
  const showFile = fileOptions(panel, source, preview, chat, clearView);
  const content = () => source.hidden ? preview : source;
  const focusFile = () => { content().focus({ preventScroll: true }); };
  // Opening the Edit menu temporarily moves focus out of either pane.
  let focused = false;
  panel.addEventListener("focusin", () => { focused = true; });
  main.addEventListener("focusin", () => { focused = false; });
  sidebar.addEventListener("focusin", () => { focused = false; });
  const overlay = matchMedia("(width < 940px)");
  let owner: HTMLButtonElement | undefined;
  // Selection changes rebuild all draft chips. Match the original snapshot,
  // never a filename or path. History must not keep removed files alive.
  const closed = new WeakMap<ViewerChat, WeakRef<Snapshot>[]>();

  const layout = () => {
    main.inert = sidebar.inert = overlay.matches && !panel.hidden;
    if (main.inert && !panel.contains(document.activeElement)) focusFile();
  };
  overlay.addEventListener("change", layout);

  const display = (visible: boolean) => {
    panel.hidden = !visible;
    trigger.hidden = !owner;
    trigger.setAttribute("aria-pressed", String(visible));
    owner?.setAttribute("aria-expanded", String(visible));
    layout();
  };
  const closeTab = (restore: boolean) => {
    showFile();
    title.textContent = "";
    const previous = owner;
    const current = chat();
    const file = previous && snapshots.get(previous);
    if (restore && current && file) {
      const history = closed.get(current) ?? [];
      history.push(new WeakRef(file));
      closed.set(current, history.slice(-25));
    }
    previous?.setAttribute("aria-expanded", "false");
    owner = undefined;
    display(false);
    if (restore) previous?.focus({ preventScroll: true });
  };
  // Temporarily hiding a tab keeps its DOM, including the scroll offsets.
  const collapse = () => {
    const restore = panel.contains(document.activeElement);
    clearView();
    display(false);
    if (restore) owner?.focus({ preventScroll: true });
  };
  const toggle = () => {
    if (!owner) return false;
    if (panel.hidden) display(true);
    else collapse();
    return true;
  };
  trigger.onclick = toggle;
  close.onclick = () => { closeTab(true); };
  panel.onkeydown = event => {
    if (event.isComposing || event.defaultPrevented || panel.querySelector(":popover-open")) return;
    const shortcut = event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
      && (event.code === "KeyW" || event.key === "F4");
    if (!shortcut && (event.key !== "Escape" || find.inFile())) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) closeTab(true);
  };
  const openTab = (button: HTMLButtonElement) => {
    const file = snapshots.get(button);
    if (!file) return;
    if (owner !== button) {
      owner?.setAttribute("aria-expanded", "false");
      owner = button;
      title.textContent = file.name;
      display(true);
      showFile(file);
    } else if (panel.hidden) display(true);
    focusFile();
  };
  document.addEventListener("click", event => {
    if (event.target instanceof HTMLButtonElement) openTab(event.target);
  });

  // Dropping a file, sending a draft and changing chats all detach the
  // original control. Release the viewer's copy at the same time.
  return {
    toggle,
    reopen() {
      const current = chat();
      const history = current && closed.get(current);
      if (!history?.length) return;
      const buttons = Array.from(main.querySelectorAll<HTMLButtonElement>(".open-file"));
      while (history.length) {
        const file = history.pop()?.deref();
        if (!file || (owner && snapshots.get(owner) === file && !panel.hidden)) continue;
        const button = buttons.find(item => snapshots.get(item) === file);
        if (button) {
          openTab(button);
          break;
        }
      }
    },
    sync() { if (owner && !owner.isConnected) closeTab(false); },
    revealChat() { if (main.inert) collapse(); },
    searchTarget: () => !panel.hidden && (focused || main.inert) ? content() : undefined,
  };
}

function fileOptions(
  panel: HTMLElement, source: HTMLElement, preview: HTMLElement, chat: CurrentChat, clearView: () => void,
) {
  const trigger = panel.querySelector<HTMLButtonElement>("#file-options");
  const notice = panel.querySelector<HTMLElement>('[role="status"]');
  const menu = panel.querySelector<HTMLElement>("#file-menu");
  const copy = menu?.querySelector<HTMLButtonElement>('[role="menuitem"]');
  const rich = menu?.querySelector<HTMLButtonElement>("#rich-preview");
  const wrap = menu?.querySelector<HTMLButtonElement>("#file-wrap");
  if (!trigger || !notice || !menu || !wrap || !copy || !rich) throw new Error("Missing file viewer options");
  const clipboard = copyNotice(notice);
  const dismiss = () => {
    menu.hidePopover();
    trigger.focus();
  };
  const setRich = (enabled: boolean) => {
    clearView();
    const rendered = enabled && renderMarkdown(preview, source.textContent);
    if (!rendered) preview.replaceChildren();
    preview.hidden = !rendered;
    source.hidden = wrap.hidden = rendered;
    rich.setAttribute("aria-checked", String(rendered));
  };
  rich.onclick = () => {
    const current = chat();
    setRich(preview.hidden === true);
    if (current) current.richPreview = !preview.hidden;
    dismiss();
  };
  copy.onclick = () => {
    dismiss();
    void clipboard.copy(source.textContent, "Copied", "Copy failed");
  };
  wrap.onclick = () => {
    wrap.setAttribute("aria-checked", String(source.classList.toggle("wrapped")));
    dismiss();
  };
  menu.onkeydown = event => {
    if (event.key === "Tab") menu.hidePopover();
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const items = [copy, rich, wrap].filter(item => !item.hidden);
    const index = items.findIndex(item => item === document.activeElement);
    const step = event.key === "ArrowUp" ? -1 : 1;
    items[(index + step + items.length) % items.length]?.focus();
  };
  return (file?: Snapshot) => {
    if (menu.matches(":popover-open")) menu.hidePopover();
    clipboard.clear();
    // Copy always reads the unchanged source. Limit synchronous parsing
    // to the same 64 KiB accepted for an inline text attachment.
    source.textContent = file?.text ?? "";
    rich.hidden = !file || file.name.lastIndexOf(".") < 1
      || !/\.(?:markdown|md|mdown|mdx|mkd)$/iu.test(file.name)
      || new TextEncoder().encode(file.text).length > 64 * 1024;
    setRich(!rich.hidden && (chat()?.richPreview ?? true));
    source.scrollTo(0, 0);
    preview.scrollTo(0, 0);
  };
}
