// Scope: Shared in-view Find bar, DOM Range highlighting, temporary activity disclosure expansion, and Return scroll snapshot across #transcript and #file-viewer.
// Excludes: Prompt draft find bar (composer/draft-find.ts), bulk activity disclosure button state (turns/activity-disclosure.ts), and cross-chat message search (chats/chat-search.ts).

import { observeActivityDisclosure } from "../turns/activity-disclosure";
import { regexFind } from "./find-regex";
import { REGEX_LIMITS } from "./find-regex-protocol";
import type { RegexFindMatch } from "./find-regex-protocol";

const limit = 1000;

interface FindBlock { nodes: { node: Text; value: string }[]; value: string }

// Yield during collection; a changed generation abandons the entire snapshot.
async function regexSnapshot(root: HTMLElement, folded: boolean, current: () => boolean): Promise<FindBlock[] | "oversized" | "cancelled"> {
  const blocks: FindBlock[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let owner: Element | null = null;
  let block: FindBlock | undefined;
  let size = 0;
  let visited = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (++visited > REGEX_LIMITS.blocks) return "oversized";
    if (visited % 128 === 0) {
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      if (!current()) return "cancelled";
    }
    if (!(node instanceof Text) || !node.length || !node.parentElement || !searchable(node.parentElement, root, folded)) continue;
    const nextOwner = node.parentElement.closest("p, pre, h2, h3, h4, h5, h6, li, dt, dd, td, th, summary, .answer, .progress-message, .file-preview");
    if (!nextOwner) continue;
    size += node.length;
    if (size > REGEX_LIMITS.source) return "oversized";
    if (nextOwner !== owner || !block) {
      block = { nodes: [], value: "" };
      blocks.push(block);
      owner = nextOwner;
    }
    block.nodes.push({ node, value: node.data });
    block.value += node.data;
  }
  return current() ? blocks : "cancelled";
}

function regexRanges(blocks: FindBlock[], matches: readonly RegexFindMatch[]): Range[] {
  return matches.map(match => {
    const block = blocks[match.block];
    if (!block) throw new Error("Missing validated regex block");
    const point = (offset: number, end: boolean): [Text, number] => {
      let base = 0;
      for (const { node, value } of block.nodes) {
        if (offset < base + value.length || (end && offset === base + value.length)) return [node, offset - base];
        base += value.length;
      }
      throw new Error("Regex match outside validated block");
    };
    const range = new Range();
    range.setStart(...point(match.start, false));
    range.setEnd(...point(match.end, true));
    return range;
  });
}

function literalPattern(query: string, matchCase: boolean, wholeWord: boolean): RegExp {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // For a punctuation edge such as the end of "C++", there is no
  // adjoining word character inside the query to test against.
  const left = wholeWord && /^[\p{L}\p{M}\p{N}_]/u.test(query) ? String.raw`(?<![\p{L}\p{M}\p{N}_])` : "";
  const right = wholeWord && /[\p{L}\p{M}\p{N}_]$/u.test(query) ? String.raw`(?![\p{L}\p{M}\p{N}_])` : "";
  return new RegExp(left + literal + right, matchCase ? "gu" : "giu");
}

// Folded public text is searchable; explicitly hidden content stays excluded.
function searchable(parent: HTMLElement, root: HTMLElement, folded: boolean): boolean {
  if (parent.closest("button:not(.file-reference), [hidden], [aria-hidden=true]")) return false;
  // The element's box can be visible while its own text is explicitly skipped.
  if (getComputedStyle(parent).contentVisibility === "hidden") return false;
  const visibility = { visibilityProperty: true, opacityProperty: true };
  if (parent.checkVisibility(visibility)) return true;
  if (!folded || !root.checkVisibility(visibility)) return false;
  let disclosure = false;
  for (let node: HTMLElement | null = parent; node && node !== root; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (
      style.display === "none" ||
      style.visibility !== "visible" ||
      style.contentVisibility === "hidden" ||
      style.opacity === "0"
    ) {
      return false;
    }
    if (node instanceof HTMLDetailsElement && !node.open) disclosure = true;
  }
  return disclosure;
}

// Only an exact visible selection in this search surface can replace its
// remembered query. Drafts and controls keep their native editing selection.
function selectedQuery(root: HTMLElement, max: number): string | undefined {
  if (document.activeElement?.closest("input, textarea, select, [contenteditable]")) return;
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  const text = selection.toString();
  if (
    !text.trim() ||
    text.length > max ||
    /[\r\n\u2028\u2029]/u.test(text) ||
    !root.contains(range.commonAncestorContainer)
  ) {
    return;
  }
  const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  let found = false;
  const nodes: Node[] = [];
  if (range.commonAncestorContainer instanceof Text) {
    nodes.push(range.commonAncestorContainer);
  }
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node);
  }
  for (const node of nodes) {
    if (!(node instanceof Text) || !range.intersectsNode(node)) continue;
    const part = range.cloneRange();
    part.selectNodeContents(node);
    if (part.compareBoundaryPoints(Range.START_TO_START, range) < 0) {
      part.setStart(range.startContainer, range.startOffset);
    }
    if (part.compareBoundaryPoints(Range.END_TO_END, range) > 0) {
      part.setEnd(range.endContainer, range.endOffset);
    }
    if (!part.toString()) continue;
    const parent = node.parentElement;
    if (
      !parent ||
      !searchable(parent, root, false) ||
      parent.closest("button, input, textarea, select, [contenteditable]")
    ) {
      return;
    }
    found = true;
  }
  return found ? text : undefined;
}

// A paragraph can span several inline Markdown nodes. Use DOM ranges
// across those nodes so highlighting never rewrites the chat or selection.
function matches(root: HTMLElement, pattern: RegExp, folded: boolean): Range[] {
  const results: Range[] = [];
  const nodes: Text[] = [];
  let block: Element | null = null;
  function scan() {
    const value = nodes.map(node => node.data).join("");
    let base = 0;
    let index = 0;
    function point(offset: number, end: boolean): [Text, number] {
      for (let node = nodes[index]; node; node = nodes[index]) {
        if (offset < base + node.length || (end && offset === base + node.length)) {
          return [node, offset - base];
        }
        base += node.length;
        index++;
      }
      throw new Error("Match outside paragraph");
    }
    for (const match of value.matchAll(pattern)) {
      const range = new Range();
      range.setStart(...point(match.index, false));
      range.setEnd(...point(match.index + match[0].length, true));
      results.push(range);
      if (results.length > limit) break;
    }
    nodes.length = 0;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!(text instanceof Text) || !text.length) continue;
    const parent = text.parentElement;
    if (!parent || !searchable(parent, root, folded)) continue;
    const owner = parent.closest(
      "p, pre, h2, h3, h4, h5, h6, li, dt, dd, td, th, summary, .answer, .progress-message, .file-preview",
    );
    if (block !== owner) {
      scan();
      if (results.length > limit) return results;
      block = owner;
    }
    if (owner) nodes.push(text);
  }
  scan();
  return results;
}

function reveal(range: Range, root: HTMLElement) {
  const nested = range.startContainer.parentElement?.closest("pre, .table-scroll");
  for (const target of new Set([nested, root])) {
    if (!target) continue;
    const viewport = target.getBoundingClientRect();
    const hit = range.getBoundingClientRect();
    if (hit.left < viewport.left || hit.right > viewport.right) {
      target.scrollLeft += hit.left - viewport.left - Math.max(0, (viewport.width - hit.width) / 2);
    }
    const inset = parseFloat(getComputedStyle(target).scrollPaddingTop) || 10;
    if (hit.top < viewport.top + inset || hit.bottom > viewport.bottom) {
      target.scrollTop += hit.top - viewport.top - Math.max(0, (viewport.height - hit.height) / 2);
    }
  }
}

// Capture only scroll offsets. Find owns this snapshot's lifetime and restores
// its temporary disclosures before returning; layout changes may move the text.
function captureFindPosition(root: HTMLElement): () => void {
  const offsets = [...root.querySelectorAll<HTMLElement>("pre, .table-scroll"), root]
    .map(node => ({ node, left: node.scrollLeft, top: node.scrollTop }));
  return () => {
    if (!root.isConnected) return;
    for (const { node, left, top } of offsets) {
      if (!root.contains(node)) continue;
      node.scrollLeft = left;
      node.scrollTop = top;
    }
  };
}

export function findInView(
  bar: HTMLElement,
  transcript: HTMLElement,
  editor: HTMLTextAreaElement,
): {
  open: (file?: HTMLElement) => void;
  close: () => void;
  reset: () => void;
  releaseFile: () => void;
  inFile: () => boolean;
  isOpen: () => boolean;
  hasMatch: () => boolean;
  // Navigate the open target without moving focus or replacing its return anchor.
  // False means Find is closed or has no matches; callers decide key handling.
  move: (previous: boolean) => boolean;
} {
  const input = bar.querySelector("input");
  const count = bar.querySelector("output");
  const previous = bar.querySelector<HTMLButtonElement>(".previous");
  const next = bar.querySelector<HTMLButtonElement>(".next");
  const dismiss = bar.querySelector<HTMLButtonElement>(".close");
  const back = bar.querySelector<HTMLButtonElement>(".return-position");
  const matchCase = bar.querySelector<HTMLButtonElement>(".match-case");
  const wholeWord = bar.querySelector<HTMLButtonElement>(".whole-word");
  const regex = bar.querySelector<HTMLButtonElement>(".regex");
  const home = bar.nextElementSibling;
  if (!input || !count || !previous || !next || !dismiss || !back || !home || !matchCase || !wholeWord || !regex) {
    throw new Error("Missing find controls");
  }
  // One visible search bar and one set of highlights. Move the bar into
  // the panel so it stays accessible when the chat is inert on narrow screens.
  let root = transcript;
  let returnPosition: (() => void) | undefined;
  let chatQuery = "";
  let fileQuery = "";
  let chatRegex = false;
  let fileRegex = false;
  let generation = 0;
  let paused = false;
  const scanner = regexFind();
  const invalidate = () => { generation++; scanner.cancel(); };
  let results: Range[] = [];
  const clearRegexResults = () => {
    results = [];
    CSS.highlights.delete("chat-match");
    CSS.highlights.delete("chat-current");
    previous.disabled = true;
    next.disabled = true;
  };
  let active = 0;
  let capped = false;
  const expanded = new Set<HTMLDetailsElement>();
  observeActivityDisclosure(transcript, scope => {
    for (const group of expanded) {
      if (scope.contains(group)) expanded.delete(group);
    }
  });
  const restore = (keep?: Node) => {
    for (const group of expanded) {
      if (keep && group.contains(keep)) continue;
      group.open = false;
      expanded.delete(group);
    }
  };
  // A manual disclosure gesture takes ownership from Find, including ancestors
  // that must stay open for the user's chosen detail to remain readable.
  transcript.addEventListener("click", event => {
    const summary = event.target instanceof Element ? event.target.closest("summary") : null;
    if (!summary) return;
    for (const group of expanded) {
      if (group.contains(summary)) expanded.delete(group);
    }
  });
  const show = (index: number, scroll: boolean) => {
    const size = results.length;
    active = size ? (index + size) % size : 0;
    const range = results[active];
    const disabled = !range;
    previous.disabled = disabled;
    next.disabled = disabled;
    CSS.highlights.delete("chat-current");
    if (!range) {
      restore();
      count.value = input.value ? "0 results" : "";
      return;
    }
    count.value = (active + 1).toString() + " / " + size.toString() + (capped ? "+ results" : " results");
    CSS.highlights.set("chat-current", new Highlight(range));
    if (scroll) {
      restore(range.startContainer);
      if (root === transcript) {
        for (let node = range.startContainer.parentElement; node && node !== root; node = node.parentElement) {
          if (!(node instanceof HTMLDetailsElement) || node.open) continue;
          expanded.add(node);
          node.open = true;
        }
      }
      reveal(range, root);
    }
  };
  const move = (previous: boolean) => {
    if (regex.ariaPressed === "true" && observer.takeRecords().length) { search(false); return false; }
    if (bar.hidden || !results.length) return false;
    show(active + (previous ? -1 : 1), true);
    if (regex.ariaPressed === "true") observer.takeRecords();
    return true;
  };
  const searchRegex = async (changed: boolean, empty: boolean) => {
    const token = generation;
    const source = root;
    const current = () => token === generation && root === source && !bar.hidden;
    const snapshot = await regexSnapshot(source, source === transcript, current);
    if (!current() || snapshot === "cancelled") return;
    if (snapshot === "oversized") {
      count.value = "This view is too large for regex. Use literal search.";
      paused = true;
      return;
    }
    const result = await scanner.search({ pattern: input.value, matchCase: source !== transcript && matchCase.ariaPressed === "true", blocks: snapshot.map(block => block.value) });
    if (!current() || result.kind === "cancelled") return;
    if (observer.takeRecords().length || snapshot.some(block => block.nodes.some(({ node, value }) => !source.contains(node) || node.data !== value))) {
      search(false);
      return;
    }
    if (result.kind !== "matches") {
      paused = true;
      input.ariaInvalid = result.kind === "invalid" ? "true" : "false";
      count.value = result.kind === "invalid" ? "Invalid regular expression. Edit your search."
        : result.kind === "timeout" ? "Regex search took too long. Edit your search or reopen Find to retry."
        : result.kind === "unavailable" ? "Regex search unavailable. Reopen Find to retry."
        : result.limit === "pattern" ? "Regex pattern is too long. Shorten your search."
        : "This view is too large for regex. Use literal search.";
      return;
    }
    results = regexRanges(snapshot, result.matches);
    capped = result.capped;
    CSS.highlights.set("chat-match", new Highlight(...results));
    show(changed ? 0 : Math.min(active, results.length - 1), (changed || (empty && source === transcript)) && bar.contains(document.activeElement));
    observer.takeRecords();
    if (!results.length && result.skippedZeroWidth) count.value = "No non-empty matches";
  };
  const search = (changed: boolean) => {
    invalidate();
    if (changed) paused = false;
    const empty = !results.length;
    const file = root !== transcript;
    if (!paused) input.ariaInvalid = "false";
    if (regex.ariaPressed === "true") {
      clearRegexResults();
      restore();
      observer.takeRecords();
      if (paused) return;
      count.value = input.value ? "Searching…" : "";
      if (input.value && !composing) void searchRegex(changed, empty);
      return;
    }
    const pattern = literalPattern(
      input.value,
      file && matchCase.ariaPressed === "true",
      file && wholeWord.ariaPressed === "true",
    );
    results = input.value ? matches(root, pattern, !file) : [];
    capped = results.length > limit;
    if (capped) results.length = limit;
    CSS.highlights.set("chat-match", new Highlight(...results));
    // Expanding a file diff can reveal a match far below the focused header.
    // Refresh the highlights there, but only navigate on a search action.
    show(changed ? 0 : Math.min(active, results.length - 1), changed || (empty && !file));
  };
  let frame = 0;
  const observer = new MutationObserver(() => {
    if (regex.ariaPressed === "true") {
      invalidate();
      clearRegexResults();
    }
    if (frame || !input.value) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      search(false);
    });
  });
  const hide = () => {
    invalidate();
    returnPosition = undefined;
    observer.disconnect();
    restore();
    cancelAnimationFrame(frame);
    frame = 0;
    CSS.highlights.delete("chat-match");
    CSS.highlights.delete("chat-current");
    results = [];
    bar.hidden = true;
  };
  const target = (view: HTMLElement) => {
    if (root === view) return;
    hide();
    root = view;
    const file = root !== transcript;
    (file ? root : home).before(bar);
    input.placeholder = file ? "Find in file…" : "Search chat…";
    const label = file ? "Find in file" : "Find in chat";
    input.ariaLabel = label;
    bar.ariaLabel = label;
    input.setAttribute("aria-controls", root.id);
    matchCase.hidden = !file;
    wholeWord.hidden = !file;
    regex.ariaPressed = String(file ? fileRegex : chatRegex);
    wholeWord.disabled = regex.ariaPressed === "true";
    input.value = file ? fileQuery : chatQuery;
  };
  const releaseFile = () => {
    target(transcript);
    fileQuery = "";
    fileRegex = false;
    matchCase.ariaPressed = "false";
    wholeWord.ariaPressed = "false";
  };
  const close = () => {
    hide();
    (root === transcript ? editor : root).focus({ preventScroll: true });
  };
  let composing = false;
  input.addEventListener("compositionstart", () => {
    composing = true;
    invalidate();
    if (regex.ariaPressed === "true") {
      clearRegexResults();
      count.value = "";
    }
  });
  input.addEventListener("compositionend", () => { composing = false; search(true); });
  input.oninput = () => {
    if (root === transcript) {
      chatQuery = input.value;
    } else {
      fileQuery = input.value;
    }
    if (!composing || regex.ariaPressed !== "true") search(true);
    else {
      invalidate();
      clearRegexResults();
      count.value = "";
    }
  };
  regex.onclick = () => {
    const enabled = regex.ariaPressed !== "true";
    regex.ariaPressed = String(enabled);
    if (root === transcript) chatRegex = enabled;
    else fileRegex = enabled;
    wholeWord.disabled = enabled;
    search(true);
    input.focus();
  };
  const holdDismissalEnter = () => {
    const hold = new AbortController();
    const release = () => { hold.abort(); };
    // Native button activation focuses Message before the physical key is up.
    // Its remaining repeats still belong to Find, including after reopening.
    document.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, signal: hold.signal });
    document.addEventListener("keyup", event => {
      if (event.key === "Enter") release();
    }, { capture: true, signal: hold.signal });
    window.addEventListener("blur", release, { once: true, signal: hold.signal });
  };
  bar.onkeydown = event => {
    if (event.isComposing || composing) return;
    if (event.key === "Enter" && (event.target === dismiss || event.target === back)
      && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      if (event.repeat) event.preventDefault();
      else holdDismissalEnter();
      return;
    }
    const arrow =
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.key === "ArrowDown" || event.key === "ArrowUp");
    const inFile = root !== transcript;
    const fromInput = event.target === input && (event.key === "Enter" || (inFile && arrow));
    const fromShortcut = inFile && event.key === "F3";
    if (!fromInput && !fromShortcut) return;
    event.preventDefault();
    move(event.shiftKey || event.key === "ArrowUp");
  };
  previous.onclick = () => {
    move(true);
  };
  next.onclick = () => {
    move(false);
  };
  for (const button of [matchCase, wholeWord]) {
    button.onclick = () => {
      button.ariaPressed = String(button.ariaPressed !== "true");
      search(true);
      input.focus();
    };
  }
  dismiss.onclick = close;
  back.onclick = () => {
    const position = returnPosition;
    if (!position) return;
    close();
    position();
  };
  return {
    isOpen: () => !bar.hidden,
    move,
    hasMatch: () => root === transcript && results.length > 0,
    inFile: () => root !== transcript && !bar.hidden,
    close,
    releaseFile,
    reset() {
      releaseFile();
      hide();
      chatQuery = "";
      chatRegex = false;
      regex.ariaPressed = "false";
      wholeWord.disabled = false;
      input.value = "";
    },
    open(file) {
      const selected = selectedQuery(file ?? transcript, input.maxLength);
      target(file ?? transcript);
      if (selected !== undefined) {
        regex.ariaPressed = "false";
        wholeWord.disabled = false;
        if (root === transcript) chatRegex = false;
        else fileRegex = false;
        input.value = selected;
        if (root === transcript) {
          chatQuery = selected;
        } else {
          fileQuery = selected;
        }
      }
      if (bar.hidden) {
        returnPosition = captureFindPosition(root);
        bar.hidden = false;
        observer.observe(root, {
          childList: true,
          characterData: true,
          subtree: true,
          attributeFilter: ["open", "hidden"],
        });
        search(true);
      } else if (selected !== undefined) {
        search(true);
      }
      input.focus();
      input.select();
    },
  };
}
