// Scope: Native save-text IPC invocation and local save-status/retry notice bar.
// Excludes: Conversation Markdown export assembly (chats/chat-export.ts) and clipboard copying (clipboard.ts).
import type { ToastHandle, Toasts } from "./toasts";
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";

export type TextCopy = { text: string; suggestedName: string };
const nativeResult = z.object({ kind: z.enum(["saved", "noSelection", "writeFailed", "busy"]) }).strict();
export type SaveTextResult = z.infer<typeof nativeResult> | { kind: "unconfirmed" };
let saving = false;
let dismissNotice: (() => void) | undefined;

// The native dialog chooses the destination. A suggestion never grants path access.
export async function saveTextCopy(copy: TextCopy): Promise<SaveTextResult> {
  if (saving) return { kind: "busy" };
  saving = true;
  try {
    const result = nativeResult.safeParse(await invoke<unknown>("save_text_copy", {
      text: copy.text,
      suggestedName: copy.suggestedName,
    }));
    return result.success ? result.data : { kind: "unconfirmed" };
  } catch {
    // The reply can be lost after the file was written. Never replay the write.
    return { kind: "unconfirmed" };
  } finally {
    saving = false;
  }
}

// Call clear when the caller's chat or snapshot changes. Already authorized
// native work can finish, but its notice and retry no longer belong to this view.
export function textSaveNotice(toasts: Toasts): {
  save: (copy: TextCopy, valid?: () => boolean) => Promise<void>;
  clear: () => void;
} {
  let notice: ToastHandle | undefined;
  let generation = 0;
  let retryCopy: TextCopy | undefined;

  function clear() {
    generation++;
    retryCopy = undefined;
    notice?.dismiss();
    notice = undefined;
    if (dismissNotice === clear) dismissNotice = undefined;
  }
  async function save(copy: TextCopy, valid: () => boolean = () => true) {
    if (saving || !valid()) return;
    dismissNotice?.();
    clear();
    dismissNotice = clear;
    const captured = { text: copy.text, suggestedName: copy.suggestedName };
    const attempt = generation;
    notice = toasts.show({ message: "Choose where to save this copy…", duration: 0 });
    const result = await saveTextCopy(captured);
    if (generation !== attempt) return;
    if (!valid()) {
      clear();
      return;
    }
    const messages = {
      saved: "Copy saved.",
      noSelection: "No file was selected; nothing was saved.",
      writeFailed: "Could not save the copy. Choose a writable destination and try again.",
      unconfirmed: "Saving could not be confirmed. Check the chosen file before saving again.",
      busy: "Another save is still in progress. Finish it before trying again.",
    };
    retryCopy = result.kind === "saved" ? undefined : captured;
    notice.update({
      message: messages[result.kind],
      tone: result.kind === "saved" ? "success" : result.kind === "noSelection" ? "info" : "error",
      duration: result.kind === "saved" ? 5000 : 0,
      actions: retryCopy ? [{ label: "Save again…", run() {
        if (generation !== attempt || retryCopy !== captured) return;
        if (!valid()) { clear(); return; }
        void save(captured, valid).catch(() => {
          if (retryCopy === captured) notice?.update({ message: messages.unconfirmed, tone: "error", duration: 0 });
        });
      } }] : [],
    });
  }
  return { save, clear };
}
