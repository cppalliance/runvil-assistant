// Scope: Modal #draft-find search dialog, paged literal Unicode matching, and native textarea range scrolling.
// Excludes: Expanded prompt layout toggle (composer-expand.ts) and transcript/file find bar (transcript/find.ts).
import { element } from "../shell/element";

type ValueRange = { getClientRects: () => DOMRectList; disconnect: () => void };

// One finder belongs to the lifetime of the existing Message textarea. Call
// sync after composer/layout changes; actions also validate their own snapshot.
// Searching and accepting only move selection: native text and Undo stay intact.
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
  if (!createRange) {
    opener.title = "Update Microsoft Edge WebView2 to use Find in draft.";
    opener.setAttribute("aria-description", opener.title);
  }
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
    origin = undefined;
    panel.close();
    results.replaceChildren();
    query.removeAttribute("aria-activedescendant");
    // WebView shares native Undo across editing hosts. Discard this temporary
    // query host so its typing cannot consume later Undo presses in Message.
    const replacement = query.cloneNode() as HTMLInputElement;
    query.replaceWith(replacement);
    query = replacement;
    query.value = "";
    query.oninput = search;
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
    if (!valid() || composing || !createRange) return;
    const match = matches[index];
    if (!match) return;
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
      const index = page + offset;
      row.onclick = () => { if (rendered === generation) choose(index); };
      results.append(row);
    }
    count.textContent = !query.value ? "Type text to find in your draft."
      : !matches.length ? "No matches"
        : `Showing ${String(page + 1)}–${String(Math.min(page + 100, matches.length))} of ${String(matches.length)} matches`;
    previous.disabled = page === 0;
    next.disabled = page + 100 >= matches.length;
    select(page);
  }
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
    if (!owner || !available() || !createRange || document.querySelector("dialog[open], :popover-open")) return;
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
  prompt.addEventListener("input", () => { if (origin) valid(); });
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
    else choose(selected);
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
      opener.disabled = !current() || !available() || !createRange;
      if (origin) valid();
    },
  };
}
