// Scope: Local chat-title editing through an inline form or dialog, including validation, cancellation, and keyboard focus.
// Excludes: Title persistence receipts, chat selection, archive/deletion authority, and shared dialog presentation.

export type TitleTarget = {
  button: HTMLButtonElement;
  available: () => boolean;
  apply: (title: string) => void;
};
type Editing = {
  target: TitleTarget;
  input: HTMLInputElement;
  error: HTMLElement;
  form: HTMLFormElement;
  inline: boolean;
  opener: Element | null;
};

export function chatTitleEditor(dialog: HTMLDialogElement, fallback: HTMLElement): {
  inline: (target: TitleTarget) => void;
  openDialog: (target: TitleTarget) => void;
  sync: () => void;
} {
  const form = dialog.querySelector("form");
  const input = dialog.querySelector("input");
  const cancel = dialog.querySelector<HTMLButtonElement>('button[type="button"]');
  if (!form || !input || !cancel) throw new Error("Missing rename controls");
  const error = document.createElement("p");
  error.id = "chat-rename-error";
  error.role = "alert";
  error.hidden = true;
  input.after(error);
  input.setAttribute("aria-describedby", error.id);
  form.noValidate = true;
  let editing: Editing | undefined;
  let composing = false;
  let handoffEnter = false;

  function focus(node: Element | null, target: TitleTarget) {
    const usable = (item: Element | null): item is HTMLElement => item instanceof HTMLElement
      && item.isConnected && item.checkVisibility() && !item.closest("[inert]") && !item.matches(":disabled");
    const choice = usable(node) ? node : usable(target.button) ? target.button : fallback;
    choice.focus({ preventScroll: true });
  }

  function close(restoreFocus: boolean) {
    const current = editing;
    if (!current) return;
    editing = undefined;
    composing = false;
    if (current.inline) {
      current.form.remove();
      current.target.button.hidden = false;
    } else if (dialog.open) dialog.close();
    if (restoreFocus) focus(current.inline ? current.target.button : current.opener, current.target);
  }

  function apply() {
    const current = editing;
    if (!current || composing) return;
    if (!current.target.available()) {
      close(true);
      return;
    }
    const title = current.input.value.trim();
    if (!title) {
      current.error.textContent = "Enter a chat title.";
      current.error.hidden = false;
      current.input.setAttribute("aria-invalid", "true");
      current.input.focus();
      return;
    }
    // Close the editor before refresh can re-enter its availability check.
    close(false);
    current.target.apply(title);
    focus(current.inline ? current.target.button : current.opener, current.target);
  }

  function bind(surface: HTMLFormElement, field: HTMLInputElement) {
    surface.onsubmit = event => { event.preventDefault(); apply(); };
    surface.onkeydown = event => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      if (event.key === "Enter" && event.target !== field && !event.isComposing && !composing && !event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.isComposing || composing || event.repeat) return;
      if (event.key === "Escape") close(true);
      else if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        handoffEnter = true;
        apply();
      }
    };
    field.oninput = () => {
      if (editing?.input !== field || !field.value.trim()) return;
      editing.error.hidden = true;
      field.removeAttribute("aria-invalid");
    };
    field.addEventListener("compositionstart", () => { composing = true; });
    field.addEventListener("compositionend", () => { composing = false; });
  }
  bind(form, input);
  cancel.onclick = () => { close(true); };
  dialog.addEventListener("close", () => {
    if (!dialog.open && editing && !editing.inline) close(true);
  });
  dialog.oncancel = event => { if (composing) event.preventDefault(); };
  document.addEventListener("pointerdown", event => {
    if (editing?.inline && event.target instanceof Node && !editing.form.contains(event.target)) close(false);
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) handoffEnter = false;
    else if (handoffEnter && !editing) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => { if (event.key === "Enter") handoffEnter = false; }, true);

  return {
    inline(target) {
      if (!target.available() || !target.button.checkVisibility()) return;
      close(false);
      const inline = document.createElement("form");
      inline.className = "chat-rename-inline";
      inline.noValidate = true;
      const title = document.createElement("input");
      title.type = "text";
      title.required = true;
      title.autocomplete = "off";
      title.ariaLabel = "Chat title";
      title.value = target.button.textContent;
      const message = document.createElement("p");
      message.id = "chat-rename-inline-error";
      message.role = "alert";
      message.hidden = true;
      title.setAttribute("aria-describedby", message.id);
      const controls = document.createElement("span");
      const applyButton = document.createElement("button");
      applyButton.type = "submit";
      applyButton.textContent = "Apply";
      const cancelButton = document.createElement("button");
      cancelButton.type = "button";
      cancelButton.textContent = "Cancel";
      cancelButton.onclick = () => { close(true); };
      controls.append(applyButton, cancelButton);
      inline.append(title, message, controls);
      bind(inline, title);
      editing = { target, input: title, error: message, form: inline, inline: true, opener: target.button };
      target.button.before(inline);
      target.button.hidden = true;
      title.select();
    },
    openDialog(target) {
      if (!target.available()) return;
      close(false);
      editing = { target, input, error, form, inline: false, opener: document.activeElement };
      input.value = target.button.textContent;
      input.removeAttribute("aria-invalid");
      error.hidden = true;
      dialog.showModal();
      input.select();
    },
    sync() {
      if (!editing) return;
      if (!editing.target.available() || (editing.inline && (!editing.form.isConnected || !editing.form.checkVisibility()))) {
        close(false);
      }
    },
  };
}
