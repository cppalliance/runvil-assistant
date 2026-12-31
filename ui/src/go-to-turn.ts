import { z } from "zod";
import { turnMessages } from "./conversation-copy";
import { element } from "./element";

type Chat = { id: string; body: HTMLElement };
type Target = { row: HTMLElement; prompt: string };
export type GoToTurnAction = { id: string; run: () => void };

// One opening binds turn numbers to exact submitted rows in the current chat.
// Preview and cancellation never select a chat or reload its composer.
export function goToTurn(transcript: HTMLElement, host: {
  current: () => Chat | undefined;
  goTo: (row: HTMLElement, leave: () => void) => boolean;
}): { action: () => GoToTurnAction | undefined; sync: () => void } {
  const dialog = element("go-to-turn", HTMLDialogElement);
  let input = element("go-to-turn-number", HTMLInputElement);
  const help = element("go-to-turn-help", HTMLElement);
  const error = element("go-to-turn-error", HTMLElement);
  const preview = element("go-to-turn-preview", HTMLElement);
  const heading = element("go-to-turn-preview-title", HTMLElement);
  const text = element("go-to-turn-text", HTMLElement);
  const cancel = element("go-to-turn-cancel", HTMLButtonElement);
  const go = element("go-to-turn-go", HTMLButtonElement);
  let snapshot: { chat: Chat; targets: Target[]; restore: () => void } | undefined;
  let composing = false;
  const held = new Set<string>();

  function targets(chat: Chat): Target[] {
    return Array.from(chat.body.children).flatMap(row => {
      const messages = turnMessages(row);
      return row instanceof HTMLElement && messages ? [{ row, prompt: messages.prompts[0] ?? "" }] : [];
    });
  }

  function captureOrigin() {
    const origin = document.activeElement;
    const field = origin instanceof HTMLTextAreaElement || origin instanceof HTMLInputElement ? origin : undefined;
    const selection = field && field.selectionStart !== null && field.selectionEnd !== null
      ? { value: field.value, start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection } : undefined;
    const selected = document.getSelection();
    const range = selected?.anchorNode && selected.focusNode
      ? { anchor: selected.anchorNode, start: selected.anchorOffset, anchorText: selected.anchorNode.textContent,
        focus: selected.focusNode, end: selected.focusOffset, focusText: selected.focusNode.textContent } : undefined;
    const scrolls = new Map<HTMLElement, { top: number; left: number }>();
    const remember = (node: Node | null) => {
      for (let item = node instanceof HTMLElement ? node : node?.parentElement; item; item = item.parentElement) {
        scrolls.set(item, { top: item.scrollTop, left: item.scrollLeft });
      }
    };
    remember(origin); remember(transcript); remember(range?.anchor ?? null); remember(range?.focus ?? null);
    return () => {
      if (origin instanceof HTMLElement && origin.isConnected && !origin.closest("[inert], :disabled")) origin.focus({ preventScroll: true });
      if (field?.isConnected && selection && field.value === selection.value) {
        field.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
      } else if (range?.anchor.isConnected && range.focus.isConnected
        && range.anchor.textContent === range.anchorText && range.focus.textContent === range.focusText
        && range.start <= (range.anchor.nodeType === Node.TEXT_NODE ? range.anchorText?.length ?? 0 : range.anchor.childNodes.length)
        && range.end <= (range.focus.nodeType === Node.TEXT_NODE ? range.focusText?.length ?? 0 : range.focus.childNodes.length)) {
        document.getSelection()?.setBaseAndExtent(range.anchor, range.start, range.focus, range.end);
      }
      for (const [item, position] of scrolls) {
        if (!item.isConnected) continue;
        item.scrollTop = position.top; item.scrollLeft = position.left;
      }
    };
  }

  function clearPreview() {
    preview.hidden = true;
    heading.textContent = text.textContent = "";
  }

  function close() {
    snapshot = undefined;
    dialog.close();
    clearPreview();
    error.textContent = "";
    // WebView shares Undo across editing hosts. Discard only this temporary
    // input so its typing cannot consume later Undo presses in Message.
    const replacement = input.cloneNode() as HTMLInputElement;
    input.replaceWith(replacement);
    input = replacement;
    input.value = "";
    input.removeAttribute("aria-invalid");
    input.oninput = update;
  }

  function valid() {
    if (snapshot && host.current() === snapshot.chat) return true;
    if (snapshot) close();
    return false;
  }

  function update() {
    clearPreview();
    if (!valid() || !snapshot) return;
    const number = z.string().trim().regex(/^[0-9]+$/u).transform(Number)
      .pipe(z.number().int().min(1).max(snapshot.targets.length)).safeParse(input.value);
    if (!number.success) {
      error.textContent = help.textContent;
      input.setAttribute("aria-invalid", "true");
      return;
    }
    const target = snapshot.targets[number.data - 1];
    if (!target) return;
    input.removeAttribute("aria-invalid");
    error.textContent = "";
    heading.textContent = `Turn ${String(number.data)}`;
    text.textContent = target.prompt || "(No message text)";
    preview.hidden = false;
    return target;
  }

  function cancelGo() {
    if (!valid() || !snapshot) return;
    const restore = snapshot.restore;
    close();
    restore();
  }

  function choose() {
    if (composing) return;
    const target = update();
    if (!target || !snapshot) return;
    // The navigation owner validates once before releasing modal inertness.
    // On a stale target it does not call close or change focus/layout.
    if (!host.goTo(target.row, close)) {
      error.textContent = "That turn is no longer available. Close and reopen Go to turn to choose from current turns.";
    }
  }

  function open(chat: Chat) {
    if (host.current() !== chat || document.querySelector("dialog[open], :popover-open")) return;
    const rows = targets(chat);
    if (!rows.length) return;
    snapshot = { chat, targets: rows, restore: captureOrigin() };
    help.textContent = `Enter a whole number from 1 to ${String(rows.length)} in this chat.`;
    input.value = "";
    input.removeAttribute("aria-invalid");
    clearPreview();
    error.textContent = "";
    composing = false;
    dialog.showModal();
    input.focus({ preventScroll: true });
  }

  input.oninput = update;
  cancel.onclick = cancelGo;
  go.onclick = choose;
  dialog.addEventListener("cancel", event => { event.preventDefault(); if (!composing) cancelGo(); });
  dialog.addEventListener("compositionstart", () => { composing = true; });
  dialog.addEventListener("compositionend", () => { composing = false; });
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    if (!event.repeat) held.delete(event.key);
    if (!dialog.open && !held.has(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    held.add(event.key);
    if (event.repeat || event.isComposing || composing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" || event.target === cancel) cancelGo();
    else choose();
  }, true);
  document.addEventListener("keyup", event => { held.delete(event.key); }, true);
  return {
    action() {
      const chat = host.current();
      if (chat && targets(chat).length) return { id: chat.id, run: () => { open(chat); } };
    },
    sync() { if (snapshot) valid(); },
  };
}
