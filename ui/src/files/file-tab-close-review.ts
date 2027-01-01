// Scope: Files close-all confirmation session, cancellation focus, and activation-key lifetime.
// Excludes: Tab identity, removal, reopen history, and panel visibility.

export function fileTabCloseReview(): {
  open: (opener: HTMLButtonElement, count: number, close: () => void) => void;
  dismiss: () => void;
} {
  const dialog = document.createElement("dialog");
  const form = document.createElement("form");
  const heading = document.createElement("h2");
  const description = document.createElement("p");
  const buttons = document.createElement("div");
  const cancel = document.createElement("button");
  const confirm = document.createElement("button");
  heading.id = "file-tabs-close-title";
  description.id = "file-tabs-close-description";
  description.textContent = "Closes every preview, including pinned tabs, without changing your files or draft.";
  dialog.setAttribute("aria-labelledby", heading.id);
  dialog.setAttribute("aria-describedby", description.id);
  buttons.className = "dialog-actions";
  cancel.type = "button";
  cancel.textContent = "Cancel";
  cancel.autofocus = true;
  confirm.type = "submit";
  confirm.textContent = "Close all tabs";
  buttons.append(cancel, confirm);
  form.append(heading, description, buttons);
  dialog.append(form);
  document.body.append(dialog);
  let review: { opener: HTMLButtonElement } | undefined;
  let composing = false;
  const held = new Set<string>();
  const blocked = new Set<string>();
  const openingKeys = new Set<string>();
  const usable = (button: HTMLButtonElement) => button.isConnected
    && button.checkVisibility() && !button.closest("[hidden], [inert]");
  function dismiss(restore = false) {
    const previous = review;
    review = undefined;
    if (dialog.open) dialog.close();
    if (restore && previous && usable(previous.opener)) previous.opener.focus({ preventScroll: true });
  }
  function open(opener: HTMLButtonElement, count: number, close: () => void) {
    if (review || count < 2 || !usable(opener)) return;
    const captured = { opener };
    review = captured;
    composing = false;
    openingKeys.clear();
    for (const key of held) { blocked.add(key); openingKeys.add(key); }
    heading.textContent = "Close " + count.toString() + " tabs?";
    form.onsubmit = event => {
      event.preventDefault();
      if (review !== captured || !dialog.open || composing || openingKeys.size) return;
      if (!usable(opener)) {
        dismiss();
        return;
      }
      // Close before the last-tab callback restores focus outside Files.
      dismiss();
      close();
    };
    dialog.showModal();
    cancel.focus();
  }
  cancel.onclick = () => { dismiss(true); };
  dialog.oncancel = event => { event.preventDefault(); if (!composing) dismiss(true); };
  dialog.onclose = () => { if (!dialog.open) dismiss(); };
  dialog.addEventListener("compositionstart", () => { composing = true; });
  dialog.addEventListener("compositionend", () => { composing = false; });
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if ((dialog.open && (event.repeat || event.isComposing || composing || blocked.has(event.key)))
      || (!dialog.open && event.repeat && blocked.has(event.key))) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    held.add(event.key);
    if (dialog.open) blocked.add(event.key);
  }, true);
  document.addEventListener("keyup", event => {
    held.delete(event.key);
    blocked.delete(event.key);
    openingKeys.delete(event.key);
  }, true);
  return { open, dismiss };
}
