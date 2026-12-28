export type EditItem = {
  label: string;
  keys: string;
  run: (() => void) | undefined;
};

type TextField = HTMLInputElement | HTMLTextAreaElement;
type ComposerEditing = {
  chatId: () => string | undefined;
  attachPaste: (text: string) => boolean;
  undoQueuedEdit: () => boolean;
};

function textField(origin: HTMLElement | undefined): TextField | undefined {
  if ((origin instanceof HTMLInputElement || origin instanceof HTMLTextAreaElement)
    && origin.selectionStart !== null && origin.selectionEnd !== null) return origin;
  return undefined;
}

function usable(field: TextField): boolean {
  return field.isConnected && field.checkVisibility() && !field.disabled && !field.closest("[inert], :disabled");
}

// The menu owns its opening focus. Editing consumes that exact field rather
// than treating another control's selection as an instruction to edit a draft.
// Native operations keep each input's input events and browser undo behavior.
export function editMenu(
  editor: HTMLTextAreaElement,
  notice: HTMLElement,
  composer: ComposerEditing,
  origin: () => HTMLElement | undefined,
): () => EditItem[] {
  let request = 0;
  let timer: number | undefined;
  const apply = (field: TextField, operation: string, value?: string) => {
    if (!usable(field) || (field.readOnly && operation !== "copy")) return;
    field.focus({ preventScroll: true });
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Preserve native text editing and undo history.
    document.execCommand(operation, false, value);
  };
  async function paste(field: TextField) {
    if (!usable(field) || field.readOnly) return;
    clearTimeout(timer);
    notice.textContent = "";
    field.focus({ preventScroll: true });
    const attempt = ++request;
    const chat = composer.chatId();
    const { value, selectionStart, selectionEnd } = field;
    // Clipboard permission can outlive this field, selection, or chat. A stale
    // result must never become a paste into whichever control is focused later.
    const current = () => attempt === request && chat === composer.chatId()
      && usable(field) && !field.readOnly && document.activeElement === field
      && value === field.value && selectionStart === field.selectionStart && selectionEnd === field.selectionEnd;
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      if (!current()) return;
      notice.textContent = field === editor ? "Use Ctrl+V to paste into the message."
        : "Use Ctrl+V to paste into the selected field.";
      timer = window.setTimeout(() => { notice.textContent = ""; }, 4000);
      return;
    }
    if (!current() || !text) return;
    if (field !== editor || !composer.attachPaste(text)) apply(field, "insertText", text);
  }

  return () => {
    const field = textField(origin());
    const available = !!field && usable(field);
    const writable = available && !field.readOnly;
    const selected = available && field.selectionStart !== field.selectionEnd;
    const documentSelection = !field && !!window.getSelection()?.toString();
    return [
      { label: "Undo", keys: "Ctrl+Z", run: writable ? () => {
        if (!usable(field) || field.readOnly) return;
        field.focus({ preventScroll: true });
        if (field !== editor || !composer.undoQueuedEdit()) apply(field, "undo");
      } : undefined },
      { label: "Redo", keys: "Ctrl+Y", run: writable ? () => { apply(field, "redo"); } : undefined },
      { label: "Cut", keys: "Ctrl+X", run: writable && selected ? () => { apply(field, "cut"); } : undefined },
      { label: "Copy", keys: "Ctrl+C", run: selected ? () => { apply(field, "copy"); } : documentSelection ? () => {
        if (!window.getSelection()?.toString()) return;
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- Retain the document selection's formatting.
        document.execCommand("copy");
      } : undefined },
      { label: "Paste", keys: "Ctrl+V", run: writable ? () => { void paste(field); } : undefined },
      { label: "Delete", keys: "Del", run: writable ? () => { apply(field, "delete"); } : undefined },
      { label: "Select All", keys: "Ctrl+A", run: available ? () => {
        if (!usable(field)) return;
        field.focus({ preventScroll: true });
        field.select();
      } : undefined },
    ];
  };
}
