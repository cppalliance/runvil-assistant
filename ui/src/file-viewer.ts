import { copyNotice } from "./clipboard";

// A text attachment always opens the exact snapshot shown on its chip.
// Never resolve the provider-facing path against the local machine.
type Snapshot = { name: string; text: string };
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

export function fileViewer(panel: HTMLElement): () => void {
  const title = panel.querySelector("h2");
  const close = panel.querySelector<HTMLButtonElement>(".close");
  const source = panel.querySelector("pre");
  const main = document.querySelector("main");
  const sidebar = document.getElementById("sidebar");
  if (!title || !close || !source || !main || !sidebar) throw new Error("Missing file viewer");
  const resetOptions = fileOptions(panel, source);
  const overlay = matchMedia("(width < 940px)");
  let owner: HTMLButtonElement | undefined;

  const layout = () => {
    main.inert = sidebar.inert = overlay.matches && !panel.hidden;
    if (main.inert && !panel.contains(document.activeElement)) source.focus();
  };
  overlay.addEventListener("change", layout);

  const hide = (restore: boolean) => {
    resetOptions();
    panel.hidden = true;
    title.textContent = "";
    source.textContent = "";
    layout();
    owner?.setAttribute("aria-expanded", "false");
    if (restore) owner?.focus({ preventScroll: true });
    owner = undefined;
  };
  close.onclick = () => { hide(true); };
  panel.onkeydown = event => {
    if (event.key !== "Escape" || event.isComposing || panel.querySelector(":popover-open")) return;
    event.preventDefault();
    event.stopPropagation();
    hide(true);
  };
  document.addEventListener("click", event => {
    const button = event.target;
    if (!(button instanceof HTMLButtonElement)) return;
    const file = snapshots.get(button);
    if (!file) return;
    if (owner !== button) {
      resetOptions();
      owner?.setAttribute("aria-expanded", "false");
      owner = button;
      owner.setAttribute("aria-expanded", "true");
      title.textContent = file.name;
      source.textContent = file.text;
      panel.hidden = false;
      source.scrollTo(0, 0);
      layout();
    }
    source.focus({ preventScroll: true });
  });

  // Dropping a file, sending a draft and changing chats all detach the
  // original control. Release the viewer's copy at the same time.
  return () => { if (owner && !owner.isConnected) hide(false); };
}

function fileOptions(panel: HTMLElement, source: HTMLElement) {
  const trigger = panel.querySelector<HTMLButtonElement>("#file-options");
  const notice = panel.querySelector<HTMLElement>('[role="status"]');
  const menu = panel.querySelector<HTMLElement>("#file-menu");
  const copy = menu?.querySelector<HTMLButtonElement>('[role="menuitem"]');
  const wrap = menu?.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]');
  if (!trigger || !notice || !menu || !wrap || !copy) throw new Error("Missing file viewer options");
  const clipboard = copyNotice(notice);
  function dismiss() {
    menu?.hidePopover();
    trigger?.focus();
  }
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
    (document.activeElement === copy ? wrap : copy).focus();
  };
  return () => {
    if (menu.matches(":popover-open")) menu.hidePopover();
    clipboard.clear();
  };
}
