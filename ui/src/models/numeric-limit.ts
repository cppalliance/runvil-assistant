// Scope: Shared numeric-limit modal dialog state machine plus #generation-limit and #tool-limit bindings.
// Excludes: Model/effort control coordination (model-controls.ts), draft persistence (chats/draft-storage.ts), and turn admission checks.
import { z } from "zod";
import type { Chat, Workspace } from "../chats/chat";
import { MAX_TOOL_CALLS } from "../protocol";
import { element } from "../shell/element";

export type NumericLimitHost = {
  ensureChat: () => Chat;
  available: () => boolean;
  changed: () => void;
};

// One dialog edits one exact composer. Only Apply changes its setting.
function numericLimit(
  state: Workspace,
  {
    id,
    field,
    maximum,
    defaultLabel,
  }: {
    id: string;
    field: "maxTokens" | "maxToolCalls";
    maximum: number;
    defaultLabel: string;
  },
  { ensureChat, available, changed }: NumericLimitHost,
): { sync: () => void } {
  const limit = z.string().trim().regex(/^\d+$/u).transform(Number).pipe(z.int().min(1).max(maximum));
  const opener = element(id, HTMLButtonElement);
  const value = element(`${id}-value`, HTMLElement);
  const panel = element(`${id}-dialog`, HTMLDialogElement);
  const form = element(`${id}-form`, HTMLFormElement);
  let input = element(`${id}-input`, HTMLInputElement);
  const useDefault = element(`${id}-default`, HTMLInputElement);
  const error = element(`${id}-error`, HTMLElement);
  const cancel = element(`${id}-cancel`, HTMLButtonElement);
  const held = new Set<string>();
  let origin: { chat: Chat | undefined; project: string | null } | undefined;
  let composing = false;

  function editable() {
    return available() && !state.active?.queue.editing;
  }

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
      error.textContent = `Enter a whole number from 1 to ${String(maximum)}, or choose Default.`;
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    const choice = useDefault.checked ? null : parsed.data;
    if (choice === undefined) return;
    const chat = ensureChat();
    chat[field] = choice;
    dismiss();
    changed();
  }

  opener.onclick = () => {
    if (!editable() || document.querySelector("dialog[open], :popover-open")) return;
    origin = { chat: state.active, project: state.project };
    const current = state.active?.[field] ?? null;
    useDefault.checked = current === null;
    input.value = current === null ? "" : String(current);
    input.disabled = useDefault.checked;
    composing = false;
    clearError();
    panel.showModal();
    if (useDefault.checked) {
      useDefault.focus();
    } else {
      input.focus();
      input.select();
    }
  };

  useDefault.onchange = () => {
    input.disabled = useDefault.checked;
    clearError();
    if (!useDefault.checked) input.focus();
  };

  input.oninput = clearError;
  form.onsubmit = event => {
    event.preventDefault();
    apply();
  };
  cancel.onclick = dismiss;
  panel.addEventListener("cancel", event => {
    event.preventDefault();
    if (!composing) dismiss();
  });
  panel.addEventListener("close", () => {
    if (!panel.open) origin = undefined;
  });
  panel.addEventListener("compositionstart", () => {
    composing = true;
  });
  panel.addEventListener("compositionend", () => {
    composing = false;
  });

  // Keep a held Enter/Escape from reaching Message after the dialog closes.
  document.addEventListener(
    "keydown",
    event => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      if (!event.repeat) held.delete(event.key);
      if (!panel.open && !held.has(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      held.add(event.key);
      if (
        event.repeat ||
        event.isComposing ||
        composing ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      if (event.key === "Escape" || event.target === cancel) {
        dismiss();
      } else {
        apply();
      }
    },
    true,
  );
  document.addEventListener(
    "keyup",
    event => {
      held.delete(event.key);
    },
    true,
  );

  return {
    sync() {
      opener.disabled = !editable();
      value.textContent =
        state.active?.[field] === null || state.active?.[field] === undefined
          ? defaultLabel
          : String(state.active[field]);
      if (origin) valid();
    },
  };
}

export function generationLimit(state: Workspace, host: NumericLimitHost): { sync: () => void } {
  return numericLimit(
    state,
    {
      id: "generation-limit",
      field: "maxTokens",
      maximum: 4294967295,
      defaultLabel: "Default",
    },
    host,
  );
}

export function toolLimit(state: Workspace, host: NumericLimitHost): { sync: () => void } {
  element("tool-limit-default-label", HTMLElement).textContent = `Default — ${String(MAX_TOOL_CALLS)} calls`;
  element("tool-limit-range", HTMLElement).textContent = `Whole number from 1 to ${String(MAX_TOOL_CALLS)}.`;
  return numericLimit(
    state,
    {
      id: "tool-limit",
      field: "maxToolCalls",
      maximum: MAX_TOOL_CALLS,
      defaultLabel: `Default (${String(MAX_TOOL_CALLS)})`,
    },
    host,
  );
}
