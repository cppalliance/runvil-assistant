// Scope: Expanded prompt editor layout toggle (#expand-prompt, Ctrl+Shift+E, Escape collapse) and draftFind availability.
// Excludes: Modal find-in-draft search dialog (draft-find.ts) and core prompt editing/submission (composer.ts).
import { element } from "../shell/element";
import { draftFind } from "./draft-find";

// Enlarge the existing editor. Text, selection, native Undo and attachments
// remain owned by the ordinary composer throughout the view change.
export function composerExpand(
  prompt: HTMLTextAreaElement,
  { current, writable, editingQueued, startDraft }: {
    current: () => object | undefined;
    writable: () => boolean;
    editingQueued: () => boolean;
    startDraft: () => void;
  },
): { sync: () => void; collapse: () => void } {
  const view = element("view", HTMLElement);
  const button = element("expand-prompt", HTMLButtonElement);
  const host = prompt.closest(".composer");
  if (!host) throw new Error("Missing composer");
  let expanded = false;
  let origin: object | undefined;
  let composing = false;
  let escapeHeld = false;
  const nested = () => document.querySelector("dialog[open], :popover-open");
  const finder = draftFind(prompt, { current, available: () => expanded && writable() && !editingQueued() });

  function set(value: boolean, focus: boolean) {
    expanded = value;
    origin = value ? current() : undefined;
    view.classList.toggle("expanded", value);
    button.setAttribute("aria-expanded", String(value));
    const label = value ? "Collapse message editor" : "Expand message editor";
    button.setAttribute("aria-label", label);
    button.title = label + " (Ctrl+Shift+E)";
    finder.sync();
    if (focus) prompt.focus({ preventScroll: true });
  }
  function toggle() {
    if (!writable() || nested()) return;
    if (!expanded) startDraft();
    set(!expanded, true);
  }
  button.onclick = toggle;
  prompt.addEventListener("compositionstart", () => { composing = true; });
  prompt.addEventListener("compositionend", () => { composing = false; });
  host.addEventListener("keydown", event => {
    if (!(event instanceof KeyboardEvent) || event.defaultPrevented) return;
    if (event.code === "KeyE" && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey
      && event.target === prompt) {
      if (event.isComposing || composing || nested()) return;
      event.preventDefault();
      if (!event.repeat) toggle();
      return;
    }
    if (event.key !== "Escape" || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey
      || event.target instanceof HTMLSelectElement) return;
    if (!event.repeat) escapeHeld = false;
    if ((!expanded && !escapeHeld) || nested()) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.isComposing || composing) return;
    escapeHeld = true;
    if (!event.repeat) set(false, true);
  });
  host.addEventListener("keyup", event => {
    if (event instanceof KeyboardEvent && event.key === "Escape") escapeHeld = false;
  });
  return {
    collapse() { if (expanded) set(false, false); },
    sync() {
      button.disabled = !writable();
      if (expanded && (origin !== current() || !writable())) set(false, false);
      finder.sync();
    },
  };
}
