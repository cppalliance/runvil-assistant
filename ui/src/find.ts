const limit = 1000;

function literalPattern(query: string, matchCase: boolean, wholeWord: boolean): RegExp {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // For a punctuation edge such as the end of "C++", there is no
  // adjoining word character inside the query to test against.
  const left = wholeWord && /^[\p{L}\p{M}\p{N}_]/u.test(query) ? String.raw`(?<![\p{L}\p{M}\p{N}_])` : "";
  const right = wholeWord && /[\p{L}\p{M}\p{N}_]$/u.test(query) ? String.raw`(?![\p{L}\p{M}\p{N}_])` : "";
  return new RegExp(left + literal + right, matchCase ? "gu" : "giu");
}

// A paragraph can span several inline Markdown nodes. Use DOM ranges
// across those nodes so highlighting never rewrites the chat or selection.
function matches(root: HTMLElement, pattern: RegExp): Range[] {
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
    if (!parent || parent.closest("button:not(.file-reference), [hidden], [aria-hidden=true]")
      || !parent.checkVisibility()) continue;
    const owner = parent.closest("p, pre, h2, h3, h4, h5, h6, li, dt, dd, td, th, summary, .answer, .progress-message, .file-preview");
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

export function findInView(bar: HTMLElement, transcript: HTMLElement, editor: HTMLTextAreaElement): {
  open: (file?: HTMLElement) => void;
  close: () => void;
  reset: () => void;
  releaseFile: () => void;
  inFile: () => boolean;
  isOpen: () => boolean;
  hasMatch: () => boolean;
} {
  const input = bar.querySelector("input");
  const count = bar.querySelector("output");
  const previous = bar.querySelector<HTMLButtonElement>(".previous");
  const next = bar.querySelector<HTMLButtonElement>(".next");
  const dismiss = bar.querySelector<HTMLButtonElement>(".close");
  const matchCase = bar.querySelector<HTMLButtonElement>(".match-case");
  const wholeWord = bar.querySelector<HTMLButtonElement>(".whole-word");
  const home = bar.nextElementSibling;
  if (!input || !count || !previous || !next || !dismiss || !home || !matchCase || !wholeWord) {
    throw new Error("Missing find controls");
  }

  // One visible search bar and one set of highlights. Move the bar into
  // the panel so it stays accessible when the chat is inert on narrow screens.
  let root = transcript;
  let chatQuery = "";
  let fileQuery = "";
  let results: Range[] = [];
  let active = 0;
  let capped = false;
  const show = (index: number, scroll: boolean) => {
    const size = results.length;
    active = size ? (index + size) % size : 0;
    const range = results[active];
    previous.disabled = next.disabled = !range;
    CSS.highlights.delete("chat-current");
    if (!range) {
      count.value = input.value ? "0 results" : "";
      return;
    }
    count.value = (active + 1).toString() + " / " + size.toString() + (capped ? "+ results" : " results");
    CSS.highlights.set("chat-current", new Highlight(range));
    if (scroll) reveal(range, root);
  };

  const search = (changed: boolean) => {
    const empty = !results.length;
    const file = root !== transcript;
    results = input.value ? matches(root, literalPattern(input.value,
      file && matchCase.ariaPressed === "true", file && wholeWord.ariaPressed === "true")) : [];
    capped = results.length > limit;
    if (capped) results.length = limit;
    CSS.highlights.set("chat-match", new Highlight(...results));
    // Expanding a file diff can reveal a match far below the focused header.
    // Refresh the highlights there, but only navigate on a search action.
    show(changed ? 0 : Math.min(active, results.length - 1), changed || (empty && !file));
  };

  let frame = 0;
  const observer = new MutationObserver(() => {
    if (frame || !input.value) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      search(false);
    });
  });

  const hide = () => {
    observer.disconnect();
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
    input.ariaLabel = bar.ariaLabel = file ? "Find in file" : "Find in chat";
    input.setAttribute("aria-controls", root.id);
    matchCase.hidden = wholeWord.hidden = !file;
    input.value = file ? fileQuery : chatQuery;
  };
  const releaseFile = () => {
    target(transcript);
    fileQuery = "";
    matchCase.ariaPressed = wholeWord.ariaPressed = "false";
  };
  const close = () => {
    hide();
    (root === transcript ? editor : root).focus({ preventScroll: true });
  };
  input.oninput = () => {
    if (root === transcript) chatQuery = input.value;
    else fileQuery = input.value;
    search(true);
  };
  bar.onkeydown = event => {
    if (event.isComposing) return;
    const arrow = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey
      && (event.key === "ArrowDown" || event.key === "ArrowUp");
    const inFile = root !== transcript;
    if (!(event.target === input && (event.key === "Enter" || (inFile && arrow)))
      && !(inFile && event.key === "F3")) return;
    event.preventDefault();
    show(active + (event.shiftKey || event.key === "ArrowUp" ? -1 : 1), true);
  };
  previous.onclick = () => { show(active - 1, true); };
  next.onclick = () => { show(active + 1, true); };
  for (const button of [matchCase, wholeWord]) {
    button.onclick = () => {
      button.ariaPressed = String(button.ariaPressed !== "true");
      search(true);
      input.focus();
    };
  }
  dismiss.onclick = close;
  return {
    isOpen: () => !bar.hidden,
    hasMatch: () => root === transcript && results.length > 0,
    inFile: () => root !== transcript && !bar.hidden,
    close, releaseFile,
    reset() {
      releaseFile();
      hide();
      chatQuery = input.value = "";
    },
    open(file) {
      target(file ?? transcript);
      if (bar.hidden) {
        bar.hidden = false;
        observer.observe(root, {
          childList: true, characterData: true, subtree: true, attributeFilter: ["open", "hidden"],
        });
        search(true);
      }
      input.focus();
      input.select();
    },
  };
}
