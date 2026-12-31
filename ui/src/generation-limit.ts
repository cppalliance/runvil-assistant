import { z } from "zod";
import type { Chat, Workspace } from "./chat";
import { element } from "./element";

const limit = z.string().trim().regex(/^\d+$/u).transform(Number).pipe(z.uint32().positive());

// One dialog edits one exact composer. Only Apply changes its setting.
export function generationLimit(
  state: Workspace,
  { ensureChat, available, changed }: {
    ensureChat: () => Chat; available: () => boolean; changed: () => void;
  },
): { sync: () => void } {
  const opener = element("generation-limit", HTMLButtonElement);
  const value = element("generation-limit-value", HTMLElement);
  const panel = element("generation-limit-dialog", HTMLDialogElement);
  const form = element("generation-limit-form", HTMLFormElement);
  let input = element("generation-limit-input", HTMLInputElement);
  const useDefault = element("generation-limit-default", HTMLInputElement);
  const error = element("generation-limit-error", HTMLElement);
  const cancel = element("generation-limit-cancel", HTMLButtonElement);
  const held = new Set<string>();
  let origin: { chat: Chat | undefined; project: string | null } | undefined;
  let composing = false;

  function editable() { return available() && !state.active?.queue.editing; }
  function dismiss() {
    origin = undefined;
    panel.close();
    // WebView shares native Undo across editing hosts. Retire this temporary
    // input so typing a limit never consumes later Undo presses in Message.
    const replacement = input.cloneNode() as HTMLInputElement;
    input.replaceWith(replacement);
    input = replacement;
    input.value = "";
    input.oninput = clearError;
  }
  function valid() {
    if (!origin || origin.chat !== state.active || origin.project !== state.project || !editable()) {
      if (panel.open) dismiss();
      return false;
    }
    return true;
  }
  function clearError() {
    error.textContent = "";
    input.removeAttribute("aria-invalid");
  }
  function apply() {
    if (!valid() || composing) return;
    const parsed = limit.safeParse(input.value);
    if (!useDefault.checked && !parsed.success) {
      error.textContent = "Enter a whole number from 1 to 4294967295, or choose Default.";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    const maxTokens = useDefault.checked ? null : parsed.data;
    if (maxTokens === undefined) return;
    const chat = ensureChat();
    chat.maxTokens = maxTokens;
    dismiss();
    changed();
  }
  opener.onclick = () => {
    if (!editable() || document.querySelector("dialog[open], :popover-open")) return;
    origin = { chat: state.active, project: state.project };
    const current = state.active?.maxTokens ?? null;
    useDefault.checked = current === null;
    input.value = current === null ? "" : String(current);
    input.disabled = useDefault.checked;
    composing = false;
    clearError();
    panel.showModal();
    if (useDefault.checked) useDefault.focus();
    else { input.focus(); input.select(); }
  };
  useDefault.onchange = () => {
    input.disabled = useDefault.checked;
    clearError();
    if (!useDefault.checked) input.focus();
  };
  input.oninput = clearError;
  form.onsubmit = event => { event.preventDefault(); apply(); };
  cancel.onclick = dismiss;
  panel.addEventListener("cancel", event => { event.preventDefault(); if (!composing) dismiss(); });
  panel.addEventListener("close", () => { if (!panel.open) origin = undefined; });
  panel.addEventListener("compositionstart", () => { composing = true; });
  panel.addEventListener("compositionend", () => { composing = false; });
  // Keep a held Enter/Escape from reaching Message after the dialog closes.
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    if (!event.repeat) held.delete(event.key);
    if (!panel.open && !held.has(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    held.add(event.key);
    if (event.repeat || event.isComposing || composing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" || event.target === cancel) dismiss();
    else apply();
  }, true);
  document.addEventListener("keyup", event => { held.delete(event.key); }, true);
  return {
    sync() {
      opener.disabled = !editable();
      value.textContent = state.active?.maxTokens === null || state.active?.maxTokens === undefined
        ? "Default" : String(state.active.maxTokens);
      if (origin) valid();
    },
  };
}
