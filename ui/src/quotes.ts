type Attach = (text: string, input?: HTMLTextAreaElement) => boolean;

function place(control: HTMLElement, rect: DOMRect, bounds: DOMRect) {
  const left = (rect.left + rect.right - control.offsetWidth) / 2;
  const above = rect.top - control.offsetHeight - 6;
  const top = above >= bounds.top ? above : Math.min(rect.bottom + 6, bounds.bottom - control.offsetHeight);
  control.style.top = Math.max(6, top).toString() + "px";
  const min = Math.max(6, Math.min(bounds.left + 6, innerWidth - control.offsetWidth - 6));
  control.style.left = Math.max(min, Math.min(left, innerWidth - control.offsetWidth - 6)).toString() + "px";
}

// Only source text has an exact line mapping. A rendered Markdown passage
// may span several nodes, so give it the filename without guessing a line.
function passageLocation(file: HTMLElement, range: Range): string {
  // Project previews put their approved path in the heading tooltip. The
  // browser clears it before loading or showing an attachment snapshot.
  const heading = file.closest("aside")?.querySelector("h2");
  const name = heading?.title || heading?.textContent || "";
  if (!file.matches(".file-source") || !(range.startContainer instanceof Text)) return name;
  const original = range.startContainer.data;
  let start = 1;
  let end = 1;
  const breaks = /\r\n?|\n/g;
  while (breaks.test(original) && breaks.lastIndex < range.endOffset) {
    end++;
    if (breaks.lastIndex <= range.startOffset) start = end;
  }
  return name + (start === end ? " · Line " + start.toString() : " · Lines " + start.toString() + "–" + end.toString());
}

function fileNote(panel: HTMLElement, attach: Attach) {
  const note = panel.querySelector<HTMLFormElement>("#file-note");
  const input = note?.querySelector("textarea");
  if (!note || !input) throw new Error("Missing file note editor");
  let passage = "";
  let anchor: { file: HTMLElement; range: Range } | undefined;
  const position = () => {
    if (!anchor) return;
    const bounds = anchor.file.getBoundingClientRect();
    note.style.maxWidth = Math.max(0, bounds.width - 20).toString() + "px";
    place(note, anchor.range.getBoundingClientRect(), bounds);
  };
  const resize = new ResizeObserver(position);
  note.onbeforetoggle = event => {
    if (event.newState === "closed") {
      resize.disconnect();
      CSS.highlights.delete("file-quote");
      anchor = undefined;
      passage = "";
      input.value = "";
      input.setCustomValidity("");
    }
  };
  // Keep an unfinished note if focus falls back into the same preview.
  // A new preview, chat, cancellation or submission invalidates the anchor.
  note.addEventListener("focusout", event => {
    const current = anchor;
    // A background tab may not paint again until focus has returned.
    if (!current || !document.hasFocus()) return;
    if (event.relatedTarget instanceof Node && note.contains(event.relatedTarget)) return;
    requestAnimationFrame(() => {
      if (current !== anchor || !document.hasFocus() || note.contains(document.activeElement)) return;
      if (input.value.trim() && current.file.contains(document.activeElement)) {
        input.focus({ preventScroll: true });
      } else note.hidePopover();
    });
  });
  note.onkeydown = event => {
    if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    const file = anchor?.file;
    note.hidePopover();
    file?.focus({ preventScroll: true });
  };
  input.oninput = () => { input.setCustomValidity(""); };
  input.onkeydown = event => {
    if (event.isComposing || event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (!event.repeat) note.requestSubmit();
  };
  note.onsubmit = event => {
    event.preventDefault();
    if (!passage) return;
    const comment = input.value.trim();
    const quote = passage + (comment ? "\n\n" + comment : "");
    if (attach(quote, input) && note.matches(":popover-open")) note.hidePopover();
  };
  return {
    editing: () => note.matches(":popover-open"),
    cancel() { if (note.matches(":popover-open")) note.hidePopover(); },
    open(file: HTMLElement, range: Range, text: string) {
      passage = passageLocation(file, range) + "\n" + text;
      anchor = { file, range };
      CSS.highlights.set("file-quote", new Highlight(range));
      note.showPopover();
      position();
      resize.observe(file);
      resize.observe(note);
      input.focus();
    },
  };
}

// Offer a quote only within one reply or one visible file. Keep the DOM
// selection native so Ctrl+C still works as usual.
export function quoteSelection(
  transcript: HTMLElement, panel: HTMLElement, add: HTMLButtonElement, canEdit: () => boolean, attach: Attach,
): () => void {
  const note = fileNote(panel, (text, input) => canEdit() && attach(text, input));
  let selected: { text: string; range: Range; file: HTMLElement | null; content: Element } | undefined;
  const hide = () => {
    selected = undefined;
    if (add.matches(":popover-open")) add.hidePopover();
  };
  const show = () => {
    const selection = window.getSelection();
    if (!canEdit() || !selection?.rangeCount || selection.isCollapsed || note.editing()
      || document.querySelector("dialog[open]")) {
      hide();
      return;
    }
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const container = node instanceof Element ? node : node.parentElement;
    const reply = container?.closest(".answer.formatted, .progress-message.formatted");
    const file = container?.closest<HTMLElement>(".file-source, .file-preview") ?? null;
    const content = file ?? reply;
    if (!content?.checkVisibility() || !(file ? panel : transcript).contains(content)) {
      hide();
      return;
    }
    const text = file?.matches(".file-source") ? range.toString() : selection.toString().trim();
    if (!text.trim() || container?.closest("button, .snippet-bar")) {
      hide();
      return;
    }
    const bounds = (file ?? transcript).getBoundingClientRect();
    const rect = range.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
      hide();
      return;
    }
    selected = { text, range, file, content };
    if (!add.matches(":popover-open")) add.showPopover();
    place(add, rect, bounds);
  };
  document.addEventListener("selectionchange", show);
  for (const view of [transcript, panel]) {
    view.addEventListener("scroll", () => { if (selected) show(); }, true);
  }
  window.addEventListener("resize", hide);
  document.addEventListener("keydown", event => {
    if (!selected) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hide();
      window.getSelection()?.removeAllRanges();
      return;
    }
    if (event.code !== "Digit1" || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey
      || event.key.length !== 1 || /[a-z]/i.test(event.key) || event.repeat || event.isComposing || event.defaultPrevented
      || !canEdit() || !add.checkVisibility()
      || document.querySelector("dialog[open], :popover-open:not(#add-quote)")) return;
    // Only the selected passage and its own toolbar can activate the shortcut.
    const { content, range } = selected;
    const target = event.target;
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || selection.getRangeAt(0) !== range
      || !(target instanceof Element)) return;
    if (!add.contains(target)) {
      if (!content.contains(target) && !target.contains(content)) return;
      if (target.closest("button, a[href], input, textarea, select, [contenteditable], [role=menuitem], [role=button]")) return;
    }
    event.preventDefault();
    event.stopPropagation();
    add.click();
  }, true);
  add.onmousedown = event => { event.preventDefault(); };
  add.onclick = () => {
    if (!canEdit()) return;
    const quote = selected;
    hide();
    window.getSelection()?.removeAllRanges();
    if (!quote) return;
    if (quote.file) note.open(quote.file, quote.range, quote.text);
    else attach(quote.text);
  };
  return () => { hide(); note.cancel(); };
}

export function quoteChip(quotes: string[]): HTMLElement {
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
  return chip;
}

export function quoteList(
  host: HTMLElement, canEdit: () => boolean, remove: () => void,
): (quotes?: string[]) => void {
  let displayed: string[] | undefined;
  const clear = document.createElement("button");
  clear.type = "button";
  clear.setAttribute("aria-label", "Remove selected text attachment");
  clear.textContent = "×";
  clear.onclick = () => { if (displayed?.length && canEdit()) remove(); };
  return quotes => {
    clear.disabled = !canEdit();
    if (displayed === quotes) return;
    displayed = quotes;
    host.replaceChildren();
    host.hidden = !quotes?.length;
    if (!quotes?.length) return;
    const chip = quoteChip(quotes);
    chip.append(clear);
    host.append(chip);
  };
}
