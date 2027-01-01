// Scope: Atomic guarded textarea range edits with native editing and portable fallback.
// Excludes: Domain formatting, reviewed dialog lifetime, and attachment or chat state.
import { fitsPrompt } from "./follow-ups";

export type DraftEditResult =
  | { kind: "applied" }
  | { kind: "refused"; message: string }
  | { kind: "superseded"; message: string };

// Offsets are half-open UTF-16 indices into source. Refusal preserves the entry
// caret; superseded may follow an edit and never restores over newer state.
// Native Undo is verified in WebView2. The range fallback promises an atomic
// replacement, not native Undo history. current must remain valid during reveal.
export function editDraft(
  prompt: HTMLTextAreaElement,
  edit: { source: string; start: number; end: number; text: string },
  context: { current(): boolean; reveal(): void },
): DraftEditResult {
  const refused = (message: string): DraftEditResult => ({ kind: "refused", message });
  const superseded = (): DraftEditResult => ({ kind: "superseded", message: "The draft changed. Review it before trying again." });
  const { source, start, end, text } = edit;
  const caret = { start: prompt.selectionStart, end: prompt.selectionEnd, direction: prompt.selectionDirection };
  const sameCaret = () => prompt.selectionStart === caret.start && prompt.selectionEnd === caret.end && prompt.selectionDirection === caret.direction;
  const fresh = () => context.current() && prompt.value === source;
  const editable = () => prompt.isConnected && !prompt.readOnly && !prompt.disabled && !prompt.closest(":disabled");
  const usable = () => editable() && prompt.checkVisibility({ visibilityProperty: true }) && !prompt.closest("[inert]");
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > source.length) {
    return refused("The replacement range is invalid. Review the draft again.");
  }
  if (!fresh()) return superseded();
  if (!editable()) return refused("This draft isn't editable. Try again when it is available.");
  // Reject oversized pieces before allocating a combined candidate.
  if (!fitsPrompt(text)) return refused("This replacement would make the message larger than 64 KB.");
  const next = source.slice(0, start) + text + source.slice(end);
  if (!fitsPrompt(next)) return refused("This replacement would make the message larger than 64 KB.");
  context.reveal();
  if (!fresh() || !sameCaret()) return superseded();
  if (!usable()) return refused("The draft is unavailable. Try again when it is editable.");
  prompt.focus({ preventScroll: true });
  if (!fresh() || !sameCaret()) return superseded();
  if (!usable() || document.activeElement !== prompt) return refused("Could not focus Message. Try again.");
  prompt.setSelectionRange(start, end);
  const direction = prompt.selectionDirection;
  const ownedRange = () => prompt.selectionStart === start && prompt.selectionEnd === end && prompt.selectionDirection === direction;
  const completed = () => context.current() && prompt.value === next
    && prompt.selectionStart === start + text.length && prompt.selectionEnd === start + text.length;
  const restore = () => { if (fresh() && ownedRange()) prompt.setSelectionRange(caret.start, caret.end, caret.direction); };
  if (!fresh() || !ownedRange()) return superseded();
  let before: Event | undefined;
  const notification = { received: false };
  const beforeInput = (event: Event) => { before = event; };
  const input = () => { notification.received = true; };
  // Observe before bubble listeners can cancel and stop propagation. Keep the
  // event itself so defaultPrevented is read after all native handlers return.
  prompt.addEventListener("beforeinput", beforeInput, true);
  prompt.addEventListener("input", input);
  let native = false;
  try {
    // Programmatic commands do not emit beforeinput in every WebView. This
    // preflight always permits cancellation; the platform may emit another.
    const preflight = new InputEvent("beforeinput", {
      inputType: "insertReplacementText", data: text, bubbles: true, cancelable: true,
    });
    prompt.dispatchEvent(preflight);
    if (!fresh() || !ownedRange()) return superseded();
    if (preflight.defaultPrevented) {
      restore();
      return refused("The editor refused this change. Try again, or Cancel.");
    }
    if (!usable() || document.activeElement !== prompt) {
      restore();
      return refused("The draft is unavailable. Try again.");
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- Preserve WebView2 native text Undo.
      native = document.execCommand("insertText", false, text);
    } catch {
      // Unsupported commands may still permit the portable range operation.
    }
    if (before?.defaultPrevented) {
      if (!fresh() || !ownedRange()) return superseded();
      restore();
      return refused("The editor refused this change. Try again, or Cancel.");
    }
    if (!native) {
      if (!fresh() || !ownedRange() || !context.current()) return superseded();
      if (!usable() || document.activeElement !== prompt) { restore(); return refused("The draft is unavailable. Try again."); }
      try { prompt.setRangeText(text, start, end, "end"); }
      catch {
        if (!fresh() || !ownedRange()) return superseded();
        restore();
        return refused("The editor refused this change. Try again, or Cancel.");
      }
    }
    if (!completed()) return superseded();
    if (!notification.received) prompt.dispatchEvent(new Event("input", { bubbles: true }));
    if (!completed()) return superseded();
    return { kind: "applied" };
  } finally {
    prompt.removeEventListener("beforeinput", beforeInput, true);
    prompt.removeEventListener("input", input);
  }
}
