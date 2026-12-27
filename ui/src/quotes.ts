// Offer a quote only for a selection wholly within one rendered reply.
// Keep the DOM selection native so Ctrl+C still works as usual.
export function quoteSelection(
  transcript: HTMLElement, add: HTMLButtonElement, attach: (text: string) => void,
): () => void {
  let selected = "";
  const hide = () => {
    selected = "";
    if (add.matches(":popover-open")) add.hidePopover();
  };
  const show = () => {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || document.querySelector("dialog[open]")) {
      hide();
      return;
    }
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const container = node instanceof Element ? node : node.parentElement;
    const reply = container?.closest(".answer.formatted, .progress-message.formatted");
    if (!reply || !transcript.contains(reply) || !reply.checkVisibility()) {
      hide();
      return;
    }
    const text = selection.toString().trim();
    if (!text || container?.closest("button, .snippet-bar")) {
      hide();
      return;
    }
    const bounds = transcript.getBoundingClientRect();
    const rect = range.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
      hide();
      return;
    }
    selected = text;
    if (!add.matches(":popover-open")) add.showPopover();
    const left = (rect.left + rect.right - add.offsetWidth) / 2;
    const above = rect.top - add.offsetHeight - 6;
    const top = above >= bounds.top ? above : Math.min(rect.bottom + 6, bounds.bottom - add.offsetHeight);
    add.style.top = top.toString() + "px";
    add.style.left = Math.max(6, Math.min(left, innerWidth - add.offsetWidth - 6)).toString() + "px";
  };
  document.addEventListener("selectionchange", show);
  transcript.addEventListener("scroll", () => { if (selected) show(); }, true);
  window.addEventListener("resize", hide);
  document.addEventListener("keydown", event => {
    if (selected && event.key === "Escape") {
      hide();
      window.getSelection()?.removeAllRanges();
    }
  }, true);
  add.onmousedown = event => { event.preventDefault(); };
  add.onclick = () => {
    const text = selected;
    hide();
    window.getSelection()?.removeAllRanges();
    if (text) attach(text);
  };
  return hide;
}

export function quoteChip(quotes: string[], remove?: () => void): HTMLElement {
  const chip = document.createElement("span");
  chip.className = "quote-chip";
  const label = document.createElement("button");
  label.type = "button";
  label.textContent = quotes.length === 1 ? "1 selection" : quotes.length.toString() + " selections";
  const preview = document.createElement("span");
  preview.popover = "auto";
  preview.className = "quote-preview";
  label.popoverTargetElement = preview;
  for (const text of quotes) {
    const passage = document.createElement("span");
    passage.textContent = "“" + text + "”";
    preview.append(passage);
  }
  preview.ontoggle = () => {
    if (!preview.matches(":popover-open")) return;
    const anchor = label.getBoundingClientRect();
    const above = anchor.top - preview.offsetHeight - 6;
    const top = above > 6 ? above : Math.min(anchor.bottom + 6, innerHeight - preview.offsetHeight - 6);
    preview.style.top = top.toString() + "px";
    preview.style.left = Math.max(6, Math.min(anchor.left, innerWidth - preview.offsetWidth - 6)).toString() + "px";
  };
  chip.append(label, preview);
  if (remove) {
    const clear = document.createElement("button");
    clear.type = "button";
    clear.setAttribute("aria-label", "Remove selected text attachment");
    clear.textContent = "×";
    clear.onclick = remove;
    chip.append(clear);
  }
  return chip;
}
