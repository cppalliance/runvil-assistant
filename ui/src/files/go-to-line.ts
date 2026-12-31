// Scope: #go-to-line Ctrl+L bar lifecycle, line-offset calculation, CSS Highlight marking, and scroll-on-cancel restoration.
// Excludes: Text Find highlights (transcript/find.ts) and source/preview pane management (file-options.ts, file-viewer.ts).
import type { findInView } from "../transcript/find";

function lineIndex(text: string, count: number): number | undefined {
  const digits = text.trim();
  if (!/^-?\d+$/u.test(digits)) return;
  const line = Number(digits);
  if (!Number.isSafeInteger(line) || line === 0) return;
  return line < 0 ? Math.max(count + line, 0) : Math.min(line, count) - 1;
}

// Navigate the visible source snapshot only. Never split or replace the text
// node used for Find, native selection, Copy file contents and file notes.
export function goToLine(
  panel: HTMLElement,
  source: HTMLElement,
  find: Pick<ReturnType<typeof findInView>, "inFile" | "close">,
): () => void {
  const bar = panel.querySelector<HTMLElement>("#go-to-line");
  const input = bar?.querySelector("input");
  const count = bar?.querySelector("#line-count");
  const close = bar?.querySelector("button");
  if (!bar || !input || !count || !close) throw new Error("Missing Go to line controls");

  let starts: number[] = [];
  let top = 0;
  let left = 0;
  const unmark = () => {
    CSS.highlights.delete("file-line");
  };
  const hide = () => {
    starts = [];
    bar.hidden = true;
    count.textContent = "";
    input.value = "";
    input.ariaInvalid = null;
  };
  const cancel = () => {
    if (bar.hidden) return;
    unmark();
    hide();
    source.scrollTo(left, top);
    source.focus({ preventScroll: true });
  };
  const show = () => {
    if (bar.hidden) return false;
    const index = lineIndex(input.value, starts.length);
    if (index === undefined) return false;
    const node = source.firstChild;
    if (!(node instanceof Text)) return true;
    const start = starts[index];
    if (start === undefined) return false;
    const end = starts[index + 1] ?? node.length;
    const range = new Range();
    range.setStart(node, start);
    range.setEnd(node, end);
    CSS.highlights.set("file-line", new Highlight(range));
    const hit = range.getClientRects()[0];
    source.scrollLeft = 0;
    // The final empty line may have no layout box.
    if (!hit) {
      source.scrollTop = source.scrollHeight;
    } else {
      source.scrollTop += hit.top + hit.height / 2 - source.getBoundingClientRect().top - source.clientHeight / 2;
    }
    return true;
  };
  input.oninput = () => {
    input.ariaInvalid = null;
    show();
  };
  close.onclick = cancel;
  bar.addEventListener("focusout", event => {
    if (bar.hidden || !document.hasFocus() || (event.relatedTarget instanceof Node && bar.contains(event.relatedTarget))) {
      return;
    }
    hide();
    unmark();
  });
  bar.onkeydown = event => {
    if (event.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape") {
      cancel();
    } else if (event.key === "Enter" && event.target === input) {
      if (show()) {
        hide();
        source.focus({ preventScroll: true });
      } else {
        input.ariaInvalid = "true";
      }
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  source.addEventListener("pointerdown", unmark);
  source.addEventListener("blur", unmark);
  panel.addEventListener("keydown", event => {
    if (
      event.code !== "KeyL"
      || !event.ctrlKey
      || event.altKey
      || event.metaKey
      || event.shiftKey
      || event.isComposing
      || event.defaultPrevented
      || !source.checkVisibility()
      || document.querySelector("dialog[open], :popover-open")
    ) {
      return;
    }
    const target = document.activeElement;
    if (
      event.target !== target
      || (target !== source && !bar.contains(target) && !(find.inFile() && target?.closest("#find")))
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (bar.hidden) {
      if (find.inFile()) find.close();
      top = source.scrollTop;
      left = source.scrollLeft;
      const breaks = /\r\n?|\n/gu;
      const text = source.textContent;
      starts = [0];
      while (breaks.test(text)) starts.push(breaks.lastIndex);
      count.textContent = "1–" + starts.length.toString();
      bar.hidden = false;
    }
    input.focus({ preventScroll: true });
    input.select();
  });
  return () => {
    hide();
    unmark();
  };
}
