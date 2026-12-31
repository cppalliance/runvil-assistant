// Scope: Single-step Undo status banner for explicit single or bulk attachment removals on the active draft.
// Excludes: Attachment validation, reading, and chip list rendering (attachment.ts) and coordinator wiring (composer-files.ts).
import type { Picked, Selection } from "./attachment";
import type { Chat } from "../chats/chat";

// Keep only the most recent explicit removal from this window's current
// draft. References share already-validated bytes; nothing is persisted.
export function attachmentUndo(
  selected: HTMLElement,
  prompt: HTMLTextAreaElement,
  { current, writable, canUndo, refresh }: {
    current: () => Chat | undefined;
    writable: () => boolean;
    canUndo: () => boolean;
    refresh: () => void;
  },
): {
  change: (files: Picked[], removed?: Picked) => void;
  removeAll: (chat: Chat, selection: Selection) => void;
  sync: () => void;
  clear: () => void;
} {
  const notice = document.createElement("div");
  notice.className = "attachment-undo";
  notice.role = "status";
  notice.hidden = true;
  const label = document.createElement("span");
  const undo = document.createElement("button");
  undo.type = "button";
  undo.textContent = "Undo";
  undo.ariaLabel = "Undo attachment removal";
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "Dismiss";
  dismiss.ariaLabel = "Dismiss attachment undo";
  notice.append(label, undo, dismiss);
  selected.after(notice);
  let pending: { chat: Chat; files: Picked[]; expected: Selection | undefined } | undefined;
  const currentRemoval = () => pending && current() === pending.chat && pending.chat.selection === pending.expected;
  function clear() {
    pending = undefined;
    notice.hidden = true;
    label.textContent = "";
  }
  undo.onclick = () => {
    if (!currentRemoval() || !pending || !canUndo()) return;
    const { chat, files } = pending;
    clear();
    chat.selection = { kind: "ready", files };
    refresh();
    prompt.focus({ preventScroll: true });
  };
  dismiss.onclick = () => {
    clear();
    prompt.focus({ preventScroll: true });
  };
  return {
    clear,
    removeAll(chat, selection) {
      if (current() !== chat || chat.selection !== selection || selection.kind !== "ready"
        || selection.files.length < 2 || !writable()) return;
      pending = { chat, files: selection.files, expected: undefined };
      delete chat.selection;
      label.textContent = "Removed all attachments";
      notice.hidden = false;
      refresh();
      prompt.focus({ preventScroll: true });
    },
    sync() {
      if (pending && !currentRemoval()) clear();
      undo.disabled = !canUndo();
    },
    change(files, removed) {
      const chat = current();
      if (!chat || !writable()) return;
      const previous = chat.selection;
      clear();
      const selection: Selection | undefined = files.length ? { kind: "ready", files } : undefined;
      if (selection) chat.selection = selection;
      else delete chat.selection;
      if (removed && previous?.kind === "ready") {
        const index = previous.files.indexOf(removed);
        const remaining = previous.files.filter((_, i) => i !== index);
        if (index >= 0 && remaining.length === files.length && remaining.every((file, i) => file === files[i])) {
          pending = { chat, files: previous.files, expected: selection };
          label.textContent = "Removed " + removed.name;
          notice.hidden = false;
        }
      }
      refresh();
      prompt.focus({ preventScroll: true });
    },
  };
}
