const limit = 1000;

// A paragraph can span several inline Markdown nodes. Use DOM ranges
// across those nodes so highlighting never rewrites the chat or selection.
function matches(root: HTMLElement, query: string): Range[] {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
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
    if (!parent || parent.closest("button, [hidden], [aria-hidden=true]") || !parent.checkVisibility()) continue;
    const owner = parent.closest("p, pre, h2, h3, h4, h5, h6, li, td, th, summary, .answer, .progress-message");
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

function reveal(range: Range, transcript: HTMLElement) {
  const nested = range.startContainer.parentElement?.closest("pre, .table-scroll");
  for (const target of [nested, transcript]) {
    if (!target) continue;
    const viewport = target.getBoundingClientRect();
    const hit = range.getBoundingClientRect();
    if (hit.left < viewport.left || hit.right > viewport.right) {
      target.scrollLeft += hit.left - viewport.left - Math.max(0, (viewport.width - hit.width) / 2);
    }
    const inset = target === transcript ? parseFloat(getComputedStyle(target).scrollPaddingTop) : 10;
    if (hit.top < viewport.top + inset || hit.bottom > viewport.bottom) {
      target.scrollTop += hit.top - viewport.top - Math.max(0, (viewport.height - hit.height) / 2);
    }
  }
}

export function findInChat(bar: HTMLElement, transcript: HTMLElement, editor: HTMLTextAreaElement): {
  open: () => void;
  close: () => void;
  reset: () => void;
  isOpen: () => boolean;
  hasMatch: () => boolean;
} {
  const input = bar.querySelector("input");
  const count = bar.querySelector("output");
  const previous = bar.querySelector<HTMLButtonElement>(".previous");
  const next = bar.querySelector<HTMLButtonElement>(".next");
  const dismiss = bar.querySelector<HTMLButtonElement>(".close");
  if (!input || !count || !previous || !next || !dismiss) throw new Error("Missing find controls");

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
    if (scroll) reveal(range, transcript);
  };

  const search = (changed: boolean) => {
    const empty = !results.length;
    results = matches(transcript, input.value);
    capped = results.length > limit;
    if (capped) results.length = limit;
    CSS.highlights.set("chat-match", new Highlight(...results));
    show(changed ? 0 : Math.min(active, results.length - 1), changed || empty);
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
  const close = () => {
    hide();
    editor.focus({ preventScroll: true });
  };
  input.oninput = () => { search(true); };
  input.onkeydown = event => {
    if (event.isComposing || event.key !== "Enter") return;
    event.preventDefault();
    show(active + (event.shiftKey ? -1 : 1), true);
  };
  previous.onclick = () => { show(active - 1, true); };
  next.onclick = () => { show(active + 1, true); };
  dismiss.onclick = close;
  return {
    isOpen: () => !bar.hidden,
    hasMatch: () => results.length > 0,
    close,
    reset() {
      hide();
      input.value = "";
    },
    open() {
      if (bar.hidden) {
        bar.hidden = false;
        observer.observe(transcript, {
          childList: true, characterData: true, subtree: true, attributeFilter: ["open", "hidden"],
        });
        search(true);
      }
      input.focus();
      input.select();
    },
  };
}
