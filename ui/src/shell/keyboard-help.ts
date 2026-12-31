// Scope: Modal keyboard-shortcuts help dialog filtering, Escape/Enter handling, and selection restoration.
// Excludes: Global keybinding registration and dispatch (shortcuts.ts, menus.ts).
// The displayed inventory also owns search spelling; bindings stay elsewhere.
export function keyboardHelp(dialog: HTMLDialogElement): () => void {
  const input = dialog.querySelector("input");
  const empty = dialog.querySelector("[role='status']");
  if (!(input instanceof HTMLInputElement) || !(empty instanceof HTMLElement)) {
    throw new Error("Missing keyboard help search controls");
  }
  const rows = Array.from(dialog.querySelectorAll("dt"), label => {
    const keys = label.nextElementSibling;
    if (!(keys instanceof HTMLElement) || keys.tagName !== "DD") {
      throw new Error("Missing keyboard help keys");
    }
    const keyLabels = Array.from(keys.querySelectorAll("kbd"), key => key.textContent);
    const terms = [label.textContent, ...keyLabels].map(text => text.toLocaleLowerCase());
    return { label, keys, terms };
  });
  const filter = () => {
    const query = input.value.trim().toLocaleLowerCase();
    let matches = 0;
    for (const { label, keys, terms } of rows) {
      const visible = terms.some(term => term.includes(query));
      label.hidden = keys.hidden = !visible;
      if (visible) matches++;
    }
    empty.hidden = matches !== 0;
  };
  input.addEventListener("input", filter);
  let restoreSelection: (() => void) | undefined;
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    const restore = restoreSelection;
    restoreSelection = undefined;
    restore?.();
  });
  let handoffEnter = false;
  dialog.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      if (event.target === input || event.isComposing || event.repeat) event.preventDefault();
      else handoffEnter = true;
    } else if (
      event.key === "Escape"
      && !event.isComposing
      && !event.ctrlKey
      && !event.altKey
      && !event.metaKey
      && !event.shiftKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      dialog.close();
    }
  });
  // A held Done activation must not submit the draft after native focus return.
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) {
      handoffEnter = false;
    } else if (handoffEnter && !dialog.open) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => {
    if (event.key === "Enter") handoffEnter = false;
  }, true);
  return () => {
    const origin = document.activeElement;
    restoreSelection = undefined;
    if (
      (origin instanceof HTMLInputElement || origin instanceof HTMLTextAreaElement)
      && origin.selectionStart !== null
      && origin.selectionEnd !== null
    ) {
      const { value, selectionStart, selectionEnd, selectionDirection } = origin;
      // Native Done restores focus but can reset the editable control's selection.
      restoreSelection = () => {
        if (
          origin.isConnected
          && document.activeElement === origin
          && origin.value === value
          && !origin.closest("[inert], :disabled")
        ) {
          origin.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
        }
      };
    }
    input.value = "";
    filter();
    handoffEnter = false;
    dialog.showModal();
    input.focus();
  };
}
