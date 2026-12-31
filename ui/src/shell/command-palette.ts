// Scope: Modal command-palette dialog filtering, IME/Enter handoff, and focus/selection restoration.
// Excludes: Command inventory wiring (shortcuts.ts) and generic listbox search rendering (search.ts).
import { searchResults } from "./search";

export type PaletteCommand = {
  id: string;
  title: string;
  keys?: string;
  run: (() => void) | undefined;
};

// A picker over existing callbacks, not an alternate command dispatcher.
export function commandPalette(
  dialog: HTMLDialogElement,
  entries: () => readonly PaletteCommand[],
  fallback: HTMLElement,
): () => void {
  const input = dialog.querySelector("input");
  const results = dialog.querySelector<HTMLElement>('[role="listbox"]');
  const empty = dialog.querySelector<HTMLElement>('[role="status"]');
  const close = dialog.querySelector("button");
  if (!input || !results || !empty || !close) throw new Error("Missing command palette controls");
  const populate = searchResults(input, results, empty);
  let previous: HTMLElement | undefined;
  let restoreSelection: (() => void) | undefined;
  let selected: string | undefined;
  let composing = false;
  let handoffEnter = false;
  const restore = () => {
    const target = previous?.isConnected && previous.checkVisibility() ? previous : fallback;
    target.focus({ preventScroll: true });
  };
  function showCommands() {
    populate(entries().filter(entry => entry.run).map(entry => ({
      title: entry.title,
      caption: entry.keys,
      choose() {
        if (!dialog.open || composing) return;
        if (!entries().find(current => current.id === entry.id)?.run) {
          showCommands();
          return;
        }
        selected = entry.id;
        dialog.close();
      },
    })));
  }
  input.addEventListener("compositionstart", () => {
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
  });
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.repeat || composing)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (event.key === "Enter") {
      handoffEnter = true;
    }
  }, true);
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
  dialog.oncancel = event => {
    if (composing) event.preventDefault();
  };
  close.onclick = () => {
    dialog.close();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    const command = selected;
    selected = undefined;
    const selection = restoreSelection;
    restoreSelection = undefined;
    populate([]);
    const run = command && entries().find(entry => entry.id === command)?.run;
    if (!run) restore();
    selection?.();
    if (run) run();
  };
  return () => {
    if (document.querySelector("dialog[open]")) return;
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const origin = previous;
    restoreSelection = undefined;
    if (
      (origin instanceof HTMLInputElement || origin instanceof HTMLTextAreaElement)
      && origin.selectionStart !== null
      && origin.selectionEnd !== null
    ) {
      const { value, selectionStart, selectionEnd, selectionDirection } = origin;
      // Native close can reset selection before the next dialog captures its opener.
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
    selected = undefined;
    composing = false;
    showCommands();
    dialog.showModal();
    input.focus();
  };
}
