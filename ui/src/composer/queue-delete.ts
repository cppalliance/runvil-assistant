// Scope: Waiting-message deletion notices, guarded Undo actions, and composer focus restoration.
// Excludes: Queue mutation eligibility (follow-ups.ts), notice clocks, persistence, and turn execution.
import type { FollowUps, QueuedMessage, QueueUndo } from "./follow-ups";
import { toastStack, type ToastHandle } from "../shell/toasts";

export function queueDelete(
  editor: HTMLTextAreaElement,
  actions: { writable: () => boolean; refresh: () => void },
): { sync: (queue: FollowUps | undefined) => void; remove: (queue: FollowUps, row: QueuedMessage) => void } {
  const toasts = toastStack(editor.ownerDocument);
  let current: FollowUps | undefined;
  let offered: { queue: FollowUps; undo: QueueUndo; notice?: ToastHandle } | undefined;
  const usable = () => editor.isConnected && editor.checkVisibility() && !editor.closest("[inert], :disabled");
  function retire() {
    const previous = offered;
    offered = undefined;
    previous?.notice?.dismiss();
  }
  function focus(queue: FollowUps, value: string, start: number, end: number, direction: "forward" | "backward" | "none") {
    if (current !== queue || !actions.writable() || !usable()) return;
    editor.setCustomValidity("");
    editor.focus({ preventScroll: true });
    if (editor.value === value) editor.setSelectionRange(start, end, direction);
  }
  return {
    sync(queue) {
      current = queue;
      if (offered && (queue !== offered.queue || !actions.writable() || !offered.undo.available())) retire();
    },
    remove(queue, row) {
      if (current !== queue || !actions.writable()) return;
      const result = queue.deleteWaiting(row);
      if (!result.removed) return;
      retire();
      const { value, selectionStart: start, selectionEnd: end, selectionDirection: direction } = editor;
      actions.refresh();
      focus(queue, value, start, end, direction);
      if (!result.undo || current !== queue || !actions.writable() || !result.undo.available()) return;
      const offer = { queue, undo: result.undo, notice: undefined as ToastHandle | undefined };
      offered = offer;
      offer.notice = toasts.show({ message: "Queued message deleted.", actions: [{ label: "Undo", run() {
        if (offered !== offer) return;
        if (current !== queue || !actions.writable() || !offer.undo.available()) { retire(); return; }
        const draft = editor.value, from = editor.selectionStart, to = editor.selectionEnd, direction = editor.selectionDirection;
        retire();
        if (!offer.undo.restore()) return;
        actions.refresh();
        focus(queue, draft, from, to, direction);
      } }] });
    },
  };
}
