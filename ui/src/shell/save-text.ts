// Scope: Native save-text IPC invocation and local save-status/retry notice bar.
// Excludes: Conversation Markdown export assembly (chats/chat-export.ts) and clipboard copying (clipboard.ts).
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
export function textSaveNotice(host: HTMLElement): {
  save: (copy: TextCopy, valid?: () => boolean) => Promise<void>;
  clear: () => void;
} {
  const notice = document.createElement("aside");
  notice.className = "save-text-notice";
  notice.setAttribute("aria-label", "Save a copy");
  notice.hidden = true;
  const message = document.createElement("p");
  message.setAttribute("role", "status");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Save again…";
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "Dismiss";
  notice.append(message, retry, dismiss);
  host.append(notice);
  let generation = 0;
  let retryCopy: TextCopy | undefined;

  function clear() {
    generation++;
    retryCopy = undefined;
    notice.hidden = true;
    retry.disabled = true;
    retry.onclick = null;
    if (dismissNotice === clear) dismissNotice = undefined;
  }
  async function save(copy: TextCopy, valid: () => boolean = () => true) {
    if (saving || !valid()) return;
    dismissNotice?.();
    clear();
    dismissNotice = clear;
    const captured = { text: copy.text, suggestedName: copy.suggestedName };
    const attempt = generation;
    notice.hidden = false;
    message.textContent = "Choose where to save this copy…";
    retry.hidden = true;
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
    message.textContent = messages[result.kind];
    retry.hidden = result.kind === "saved";
    retry.disabled = false;
    if (!retry.hidden) {
      retryCopy = captured;
      retry.onclick = () => {
        if (generation !== attempt || retryCopy !== captured || retry.disabled) return;
        if (!valid()) {
          clear();
          return;
        }
        void save(captured, valid).catch(() => {
          if (retryCopy !== captured) return;
          message.textContent = messages.unconfirmed;
        });
      };
    }
  }
  retry.onkeydown = event => {
    if (event.isComposing || event.repeat) event.preventDefault();
  };
  dismiss.onclick = clear;
  return { save, clear };
}
