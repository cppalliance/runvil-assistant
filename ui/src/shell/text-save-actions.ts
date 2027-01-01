// Scope: Registered immutable text-save buttons and their selected-view export lifetime.
// Excludes: Native save execution and result notices (save-text.ts), Markdown parsing, and conversation selection.
import { textSaveNotice, type TextCopy } from "./save-text";
import type { Toasts } from "./toasts";

const copies = new WeakMap<HTMLButtonElement, TextCopy>();

// Labels and DOM text never grant a save action or replace its captured source.
export function saveTextButton(copy: TextCopy): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  copies.set(button, { text: copy.text, suggestedName: copy.suggestedName });
  return button;
}

// Clear before replacing the selected view; sync after its content or visibility
// changes. Authorized native work may finish, but an old view cannot regain retry.
export function textSaveActions(root: HTMLElement, toasts: Toasts): {
  clear: () => void;
  sync: () => void;
} {
  const saving = textSaveNotice(toasts);
  type Origin = { button: HTMLButtonElement; parent: HTMLElement | null };
  let active: Origin | undefined;
  function available(origin: Origin) {
    const { button, parent } = origin;
    return button.parentElement === parent && root.contains(button) && button.isConnected
      && button.checkVisibility() && !button.closest("[hidden], [inert]");
  }
  function clear() {
    active = undefined;
    saving.clear();
  }
  root.addEventListener("click", event => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const button = event.target.closest("button");
    if (!(button instanceof HTMLButtonElement) || button.disabled) return;
    const copy = copies.get(button);
    if (!copy) return;
    const origin = { button, parent: button.parentElement };
    if (!available(origin)) return;
    let started = false;
    void saving.save(copy, () => {
      if (!available(origin)) return false;
      // The saver checks global single-flight before consulting validity. A
      // click during another native save must not replace the current owner.
      if (!started) { active = origin; started = true; }
      return active === origin;
    }).catch(() => {
      // Native uncertainty and retry feedback belong to the supplied saver.
    });
  });
  return { clear, sync() { if (active && !available(active)) clear(); } };
}
