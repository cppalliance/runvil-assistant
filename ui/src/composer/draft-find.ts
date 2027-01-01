// Scope: Modal draft search and reviewed literal replacement, with paged matches and textarea selection.
// Excludes: Expanded prompt layout toggle (composer-expand.ts) and transcript/file find bar (transcript/find.ts).
import { editDraft } from "./draft-edit";
import { fitsPrompt } from "./follow-ups";
import { element } from "../shell/element";

type ValueRange = { getClientRects: () => DOMRectList; disconnect: () => void };

// One finder belongs to the lifetime of the existing Message textarea. Call
// sync after composer/layout changes; actions also validate their own snapshot.
// Finding only moves selection; explicit reviewed replacement edits text once.
export function draftFind(
  prompt: HTMLTextAreaElement,
  { current, available }: { current: () => object | undefined; available: () => boolean },
): { sync: () => void } {
  const opener = element("find-draft", HTMLButtonElement);
  const panel = element("draft-find", HTMLDialogElement);
  let query = element("draft-find-query", HTMLInputElement);
  const results = element("draft-find-results", HTMLElement);
  const count = element("draft-find-count", HTMLElement);
  const previous = element("draft-find-previous", HTMLButtonElement);
  const next = element("draft-find-next", HTMLButtonElement);
  const cancel = element("draft-find-cancel", HTMLButtonElement);
  // Use the same native textarea geometry as draft mentions. Older WebViews
  // cannot reliably reveal a selection without replacing the native editor.
  const native = prompt as HTMLTextAreaElement & { createValueRange?: (start: number, end: number) => ValueRange };
  const createRange = native.createValueRange?.bind(prompt);
  const replaceToggle = document.createElement("button");
  replaceToggle.type = "button";
  replaceToggle.textContent = "Replace text…";
  const replaceFields = document.createElement("fieldset");
  replaceFields.id = "draft-replace-fields";
  replaceFields.hidden = true;
  const label = document.createElement("label");
  label.htmlFor = "draft-replace-text";
  label.textContent = "Replace with (empty deletes matched text)";
  let replacement = document.createElement("input");
  replacement.id = "draft-replace-text";
  replacement.type = "text";
  replacement.maxLength = 65536;
  const help = document.createElement("p");
  help.textContent = "Literal text, ignoring case, anywhere in this draft—including links and code. Replacement text is literal.";
  const apply = document.createElement("button");
  apply.type = "button";
  apply.id = "draft-replace-apply";
  replaceFields.append(label, replacement, help, apply);
  panel.append(replaceToggle, replaceFields);
  let applying = false;
  let origin: {
    owner: object;
    text: string;
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
    top: number;
    left: number;
  } | undefined;
  let matches: { start: number; end: number; line: number }[] = [];
  let page = 0;
  let selected = 0;
  let generation = 0;
  let composing = false;
  const held = new Set<string>();
  const unchanged = () => origin && current() === origin.owner && prompt.value === origin.text && available();

  function close() {
    generation++;
    replaceFields.hidden = true;
    origin = undefined;
    panel.close();
    results.replaceChildren();
    query.removeAttribute("aria-activedescendant");
    // WebView shares native Undo across editing hosts. Discard this temporary
    // query host so its typing cannot consume later Undo presses in Message.
    const queryHost = query.cloneNode() as HTMLInputElement;
    query.replaceWith(queryHost);
    query = queryHost;
    query.value = "";
    query.oninput = search;
    const field = replacement.cloneNode() as HTMLInputElement;
    replacement.replaceWith(field);
    replacement = field;
    replacement.value = "";
    replacement.oninput = render;
    matches = [];
  }
  function valid() {
    if (panel.open && unchanged()) return true;
    if (panel.open) close();
    return false;
  }
  function cancelSearch() {
    const saved = origin;
    if (!valid() || !saved) return;
    close();
    prompt.focus({ preventScroll: true });
    prompt.setSelectionRange(saved.start, saved.end, saved.direction);
    prompt.scrollTop = saved.top;
    prompt.scrollLeft = saved.left;
  }
  function choose(index: number) {
    if (!valid() || composing) return;
    const match = matches[index];
    if (!match) return;
    if (!createRange) {
      close();
      prompt.focus({ preventScroll: true });
      prompt.setSelectionRange(match.start, match.end);
      return;
    }
    let hit: DOMRect | undefined;
    try {
      const range = createRange(match.start, match.end);
      try {
        hit = range.getClientRects()[0];
      } finally {
        range.disconnect();
      }
    } catch {
      // Keep the modal and original selection intact so Cancel or retry is safe.
      hit = undefined;
    }
    if (!hit) {
      count.textContent = "Could not show this match. Try again, or Cancel to return to Message.";
      return;
    }
    const box = prompt.getBoundingClientRect();
    close();
    prompt.setSelectionRange(match.start, match.end);
    prompt.focus({ preventScroll: true });
    prompt.scrollTop += hit.top - box.top - prompt.clientTop - Math.max(0, (prompt.clientHeight - hit.height) / 2);
    prompt.scrollLeft += hit.left - box.left - prompt.clientLeft - Math.max(0, (prompt.clientWidth - hit.width) / 2);
  }
  function select(index: number) {
    selected = index;
    for (const [i, child] of Array.from(results.children).entries()) {
      child.setAttribute("aria-selected", String(page + i === selected));
    }
    const active = results.children[selected - page];
    if (active) {
      query.setAttribute("aria-activedescendant", active.id);
      active.scrollIntoView({ block: "nearest" });
    } else query.removeAttribute("aria-activedescendant");
  }
  function render() {
    if (!origin) return;
    const rendered = ++generation;
    results.replaceChildren();
    const text = origin.text;
    let preview = "";
    let previewLength = 0;
    for (const character of replacement.value) {
      if (previewLength++ === 160) { preview += "… (preview truncated)"; break; }
      preview += character;
    }
    for (const [offset, match] of matches.slice(page, page + 100).entries()) {
      const row = document.createElement("button");
      row.type = "button";
      row.id = "draft-match-" + String(page + offset);
      row.setAttribute("role", "option");
      row.tabIndex = -1;
      const line = document.createElement("small");
      line.textContent = `Line ${String(match.line)} · Match ${String(page + offset + 1)}`;
      const passage = document.createElement("span");
      const mark = document.createElement("mark");
      mark.textContent = text.slice(match.start, match.end);
      const lineStart = text.lastIndexOf("\n", match.start - 1) + 1;
      const lineEnd = text.indexOf("\n", match.end);
      passage.append(text.slice(Math.max(lineStart, match.start - 60), match.start), mark,
        text.slice(match.end, Math.min(lineEnd < 0 ? text.length : lineEnd, match.end + 60)));
      row.append(line, passage);
      if (!replaceFields.hidden) {
        const after = document.createElement("span");
        after.className = "draft-replacement-preview";
        after.textContent = replacement.value ? "Replace with: " + preview : "Delete matched text";
        row.append(after);
      }
      const index = page + offset;
      row.onclick = () => { if (rendered === generation) choose(index); };
      results.append(row);
    }
    count.textContent = !query.value ? "Type text to find in your draft."
      : !matches.length ? "No matches"
        : `Showing ${String(page + 1)}–${String(Math.min(page + 100, matches.length))} of ${String(matches.length)} matches`;
    if (!replaceFields.hidden) {
      const review = replacementReview();
      apply.disabled = !review.changes || review.tooLarge;
      apply.textContent = `${replacement.value ? "Replace" : "Delete"} all ${String(matches.length)} matches`;
      count.textContent = review.tooLarge ? "Replacement would exceed 64 KB. Use shorter replacement text."
        : !query.value ? "Type text to find in your draft."
          : !matches.length ? "No matches"
            : !review.changes ? "Matching text already equals the replacement."
              : `${String(matches.length)} matches · ${String(review.changes)} will change`;
    }
    previous.disabled = page === 0;
    next.disabled = page + 100 >= matches.length;
    select(page);
  }
  function replacementReview() {
    const text = origin?.text ?? "";
    const encoder = new TextEncoder();
    // Every repeated piece is counted before building the candidate string.
    const bytes = encoder.encode(replacement.value).length;
    let size = encoder.encode(text).length;
    let changes = 0;
    for (const match of matches) {
      const original = text.slice(match.start, match.end);
      size += bytes - encoder.encode(original).length;
      if (original !== replacement.value) changes++;
    }
    return { changes, tooLarge: size > 65536 || !fitsPrompt(replacement.value) };
  }
  function replaceAll() {
    if (!valid() || !origin || composing || replaceFields.hidden) return;
    const review = replacementReview();
    if (!review.changes || review.tooLarge) return;
    const saved = origin;
    const queryText = query.value;
    const replacementText = replacement.value;
    const pieces: string[] = [];
    let end = 0;
    for (const match of matches) {
      pieces.push(saved.text.slice(end, match.start), replacementText);
      end = match.end;
    }
    pieces.push(saved.text.slice(end));
    const offer = generation;
    applying = true;
    const result = editDraft(prompt, { source: saved.text, start: 0, end: saved.text.length, text: pieces.join("") }, {
      current: () => current() === saved.owner && available() && generation === offer,
      reveal: () => { panel.close(); },
    });
    applying = false;
    if (result.kind === "refused" && unchanged()) {
      // Reopen from the same control as the initial review. Native dialog
      // restoration directly into Message can reset its directional caret.
      if (!opener.isConnected) { close(); return; }
      opener.focus({ preventScroll: true });
      if (!unchanged()) { close(); return; }
      panel.showModal();
      query.value = queryText;
      replacement.value = replacementText;
      count.textContent = result.message;
      replacement.focus();
    } else close();
  }
  replaceToggle.onclick = () => {
    if (!valid()) return;
    replaceFields.hidden = false;
    render();
    replacement.focus();
  };
  replacement.oninput = render;
  apply.onclick = replaceAll;
  function search() {
    if (!valid() || !origin) return;
    query.value = query.value.slice(0, 512);
    matches = [];
    page = 0;
    if (query.value) {
      // RegExp reports offsets in the original UTF-16 text. Lowercasing the
      // whole draft would shift offsets after characters such as capital İ.
      const pattern = new RegExp(query.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
      let line = 1;
      let scanned = 0;
      for (const match of origin.text.matchAll(pattern)) {
        for (; scanned < match.index; scanned++) {
          if (origin.text[scanned] === "\n") line++;
        }
        matches.push({ start: match.index, end: match.index + match[0].length, line });
      }
    }
    render();
  }
  function movePage(delta: number) {
    if (!valid()) return;
    const target = page + delta;
    if (target < 0 || target >= matches.length) return;
    page = target;
    render();
    query.focus();
  }
  opener.onclick = () => {
    const owner = current();
    if (!owner || !available() || document.querySelector("dialog[open], :popover-open")) return;
    origin = {
      owner,
      text: prompt.value,
      start: prompt.selectionStart,
      end: prompt.selectionEnd,
      direction: prompt.selectionDirection,
      top: prompt.scrollTop,
      left: prompt.scrollLeft,
    };
    const seed = prompt.value.slice(origin.start, origin.end);
    query.value = seed.trim() && !/[\r\n]/.test(seed) && seed.length <= 512 ? seed : "";
    composing = false;
    panel.showModal();
    search();
    query.focus();
    query.select();
  };
  query.oninput = search;
  previous.onclick = () => { movePage(-100); };
  next.onclick = () => { movePage(100); };
  cancel.onclick = cancelSearch;
  panel.addEventListener("cancel", event => {
    event.preventDefault();
    cancelSearch();
  });
  panel.addEventListener("compositionstart", () => { composing = true; });
  panel.addEventListener("compositionend", () => { composing = false; });
  prompt.addEventListener("input", () => { if (origin && !applying) valid(); });
  // Own Enter/Escape until their physical release, even after focus moves back
  // into Message. Repeated keys must never submit, queue, collapse or stop.
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    if (!event.repeat) held.delete(event.key);
    if (!panel.open && !held.has(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    held.add(event.key);
    if (event.repeat || event.isComposing || composing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape") cancelSearch();
    else if (event.target === cancel) cancelSearch();
    else if (event.target === previous) movePage(-100);
    else if (event.target === next) movePage(100);
    else if (event.target === apply) replaceAll();
    else if (event.target === replaceToggle) replaceToggle.click();
    else if (event.target !== replacement) choose(selected);
  }, true);
  document.addEventListener("keyup", event => { held.delete(event.key); }, true);
  panel.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.isComposing || composing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (valid() && matches.length) select(Math.max(page, Math.min(page + 99, matches.length - 1,
      selected + (event.key === "ArrowDown" ? 1 : -1))));
  });
  return {
    sync() {
      opener.disabled = !current() || !available();
      if (origin && !applying) valid();
    },
  };
}
