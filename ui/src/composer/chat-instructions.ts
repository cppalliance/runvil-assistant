// Scope: Per-chat custom instructions schema, #chat-instructions-dialog modal editor, and historical turn-capture disclosure.
// Excludes: Durable chat settings persistence (chats/chat-settings.ts), turn input assembly (follow-up-sync.ts), and project AGENTS.md sharing (files/project-instructions.ts).
import { z } from "zod";
import type { Chat, Workspace } from "../chats/chat";
import { element } from "../shell/element";
import { MAX_CHAT_INSTRUCTIONS_BYTES } from "../protocol";

const boundedText = z.string().refine(text => new TextEncoder().encode(text).length <= MAX_CHAT_INSTRUCTIONS_BYTES);
export const chatInstructionsText = boundedText.refine(text => /[^\p{White_Space}]/u.test(text)).nullable().default(null);
const preference = boundedText
  .transform(text => /[^\p{White_Space}]/u.test(text) ? text : null);

// The dialog buffers text for one exact chat. Apply changes only its preference;
// saving and turn capture belong to their existing owners. Reconnect keeps this
// buffer while the same chat/project remains selected. Switching discards it.
export function chatInstructions(
  state: Workspace,
  host: {
    ensureChat: () => Chat;
    available: () => boolean;
    changed: () => void;
  },
): { sync: () => void } {
  const opener = element("chat-instructions", HTMLButtonElement);
  const value = element("chat-instructions-value", HTMLElement);
  const panel = element("chat-instructions-dialog", HTMLDialogElement);
  const form = element("chat-instructions-form", HTMLFormElement);
  let input = element("chat-instructions-input", HTMLTextAreaElement);
  const error = element("chat-instructions-error", HTMLElement);
  const clear = element("chat-instructions-clear", HTMLButtonElement);
  const cancel = element("chat-instructions-cancel", HTMLButtonElement);
  const applyButton = element("chat-instructions-apply", HTMLButtonElement);
  const held = new Set<string>();
  let origin: { chat: Chat | undefined; project: string | null } | undefined;
  let composing = false;

  function clearError() {
    error.textContent = "";
    input.removeAttribute("aria-invalid");
  }
  function dismiss() {
    origin = undefined;
    panel.close();
    // Native WebView Undo spans editing hosts. Retiring the temporary textarea
    // leaves Message's text, selection, attachments and Undo history untouched.
    const replacement = input.cloneNode() as HTMLTextAreaElement;
    input.replaceWith(replacement);
    input = replacement;
    input.value = "";
    input.oninput = clearError;
  }
  function valid() {
    if (origin && origin.chat === state.active && origin.project === state.project && host.available()) return true;
    if (panel.open) dismiss();
    return false;
  }
  function apply() {
    if (!valid() || composing) return;
    const parsed = preference.safeParse(input.value);
    if (!parsed.success) {
      error.textContent = "Shorten chat instructions to 64 KiB (65,536 UTF-8 bytes) or less.";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    // Applying an empty dialog need not create an otherwise empty chat.
    if (state.active || parsed.data !== null) host.ensureChat().chatInstructions = parsed.data;
    dismiss();
    host.changed();
  }
  function clearText() {
    if (!valid() || composing) return;
    input.value = "";
    clearError();
    input.focus();
  }
  opener.onclick = () => {
    if (!host.available() || document.querySelector("dialog[open], :popover-open")) return;
    origin = { chat: state.active, project: state.project };
    input.value = state.active?.chatInstructions ?? "";
    composing = false;
    clearError();
    panel.showModal();
    input.focus();
  };
  input.oninput = clearError;
  form.onsubmit = event => {
    event.preventDefault();
    apply();
  };
  clear.onclick = clearText;
  cancel.onclick = dismiss;
  panel.addEventListener("cancel", event => {
    event.preventDefault();
    if (!composing) dismiss();
  });
  panel.addEventListener("close", () => { if (!panel.open) origin = undefined; });
  panel.addEventListener("compositionstart", () => { composing = true; });
  panel.addEventListener("compositionend", () => { composing = false; });
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    if (!event.repeat) held.delete(event.key);
    if (!panel.open && !held.has(event.key)) return;
    event.stopImmediatePropagation();
    held.add(event.key);
    // Enter edits multiline guidance. It never submits the composer beneath.
    if (panel.open && event.key === "Enter" && event.target === input) return;
    event.preventDefault();
    if (event.repeat || event.isComposing || composing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" || event.target === cancel) dismiss();
    else if (event.target === clear) clearText();
    else if (event.target === applyButton) apply();
  }, true);
  document.addEventListener("keyup", event => { held.delete(event.key); }, true);
  return {
    sync() {
      opener.disabled = !host.available();
      value.textContent = state.active?.chatInstructions ? "Set" : "None";
      if (origin) valid();
    },
  };
}

// Historical disclosure reads the captured string, never the live preference.
// A turn with no capture has no disclosure, including legacy history.
export function capturedChatInstructions(text: string | null | undefined): HTMLDetailsElement | undefined {
  if (!text) return;
  const details = document.createElement("details");
  details.className = "captured-chat-instructions";
  const summary = document.createElement("summary");
  summary.textContent = "Chat instructions for this turn";
  const contents = document.createElement("pre");
  contents.textContent = text;
  details.append(summary, contents);
  return details;
}
