// A text attachment always opens the exact snapshot shown on its chip.
// Never resolve the provider-facing path against the local machine.
const snapshots = new WeakMap<HTMLButtonElement, string>();

export function openFileButton(name: string, text: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "open-file";
  button.title = "Open file";
  button.textContent = name;
  button.setAttribute("aria-label", "Open file " + name);
  button.setAttribute("aria-controls", "file-viewer");
  button.setAttribute("aria-expanded", "false");
  snapshots.set(button, text);
  return button;
}

export function fileViewer(panel: HTMLElement): () => void {
  const title = panel.querySelector("h2");
  const close = panel.querySelector("button");
  const source = panel.querySelector("pre");
  const main = document.querySelector("main");
  const sidebar = document.getElementById("sidebar");
  if (!title || !close || !source || !main || !sidebar) throw new Error("Missing file viewer");
  const overlay = matchMedia("(width < 940px)");
  let owner: HTMLButtonElement | undefined;

  const layout = () => {
    main.inert = sidebar.inert = overlay.matches && !panel.hidden;
    if (main.inert && !panel.contains(document.activeElement)) source.focus();
  };
  overlay.addEventListener("change", layout);

  const hide = (restore: boolean) => {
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
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    hide(true);
  };
  document.addEventListener("click", event => {
    const button = event.target;
    if (!(button instanceof HTMLButtonElement)) return;
    const text = snapshots.get(button);
    if (text === undefined) return;
    if (owner !== button) {
      owner?.setAttribute("aria-expanded", "false");
      owner = button;
      owner.setAttribute("aria-expanded", "true");
      title.textContent = button.textContent;
      source.textContent = text;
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
