// Scope: Go-to-line source/diff addressing, bar lifecycle, highlights, and cancel restoration.
// Excludes: Find highlights, diff parsing/rendering, and source/preview pane management.
import type { findInView } from "../transcript/find";
import { diffLocations, type DiffLocations } from "./diff-preview";

function lineIndex(text: string, count: number): number | undefined {
  const digits = text.trim();
  if (!/^-?\d+$/u.test(digits)) return;
  const line = Number(digits);
  if (!Number.isSafeInteger(line) || line === 0) return;
  return line < 0 ? Math.max(count + line, 0) : Math.min(line, count) - 1;
}

// Preserve the source's single Text node used by Find, Copy and native selection.
export function goToLine(
  panel: HTMLElement,
  source: HTMLElement,
  find: Pick<ReturnType<typeof findInView>, "inFile" | "close">,
): () => void {
  const bar = panel.querySelector<HTMLElement>("#go-to-line");
  const input = bar?.querySelector("input");
  const count = bar?.querySelector("#line-count");
  const error = bar?.querySelector<HTMLElement>("#line-error");
  const close = bar?.querySelector("button");
  const controls = bar?.querySelector<HTMLElement>("#line-diff-controls");
  const fileLabel = bar?.querySelector<HTMLElement>("#line-file-label");
  const file = bar?.querySelector<HTMLSelectElement>("#line-file");
  const side = bar?.querySelector<HTMLSelectElement>("#line-side");
  const preview = panel.querySelector<HTMLElement>("#file-preview");
  if (!bar || !input || !count || !close || !error || !controls || !fileLabel || !file || !side || !preview) {
    throw new Error("Missing Go to line controls");
  }

  let starts: number[] = [];
  let snapshot: DiffLocations | undefined;
  let view = source;
  let top = 0;
  let left = 0;
  const expanded = new Set<HTMLDetailsElement>();
  const unmark = () => { CSS.highlights.delete("file-line"); };
  const message = (text = "") => {
    input.ariaInvalid = text ? "true" : null;
    error.textContent = text;
    error.classList.toggle("sr-only", !snapshot || !text);
  };
  const hide = () => {
    starts = [];
    expanded.clear();
    snapshot = undefined;
    bar.hidden = controls.hidden = true;
    count.textContent = "";
    input.value = "";
    message();
  };
  const discard = () => { hide(); unmark(); };
  const current = () => {
    if (snapshot && (diffLocations(preview) !== snapshot || !preview.checkVisibility())) {
      discard();
      return false;
    }
    return !bar.hidden;
  };
  const cancel = () => {
    if (!current()) return;
    for (const disclosure of expanded) disclosure.open = false;
    const target = view;
    discard();
    target.scrollTo(left, top);
    target.focus({ preventScroll: true });
  };
  const mark = (range: Range, row?: HTMLElement) => {
    CSS.highlights.set("file-line", new Highlight(range));
    const hit = row?.getBoundingClientRect() ?? range.getClientRects()[0];
    view.scrollLeft = 0;
    if (!hit) view.scrollTop = view.scrollHeight;
    else view.scrollTop += hit.top + hit.height / 2 - view.getBoundingClientRect().top - view.clientHeight / 2;
  };
  const show = () => {
    if (!current()) return false;
    message();
    if (snapshot) {
      unmark();
      const digits = input.value.trim();
      const number = Number(digits);
      if (!/^\d+$/u.test(digits) || !Number.isSafeInteger(number) || number <= 0) {
        if (digits) message("Enter a positive whole file line number");
        return false;
      }
      const selected = snapshot.files[Number(file.value)];
      const matches = selected?.lines.filter(line => line[side.value === "before" ? "before" : "after"] === number) ?? [];
      const location = matches[0];
      if (matches.length !== 1 || !location || !selected) {
        message(matches.length > 1 ? "Line appears in more than one hunk" : "Line is not included in this patch");
        return false;
      }
      if (!selected.disclosure.open) {
        expanded.add(selected.disclosure);
        selected.disclosure.open = true;
      }
      const range = new Range();
      range.selectNodeContents(location.row);
      mark(range, location.row);
      return true;
    }
    const index = lineIndex(input.value, starts.length);
    if (index === undefined) return false;
    const node = source.firstChild;
    if (!(node instanceof Text)) return true;
    const start = starts[index];
    if (start === undefined) return false;
    const range = new Range();
    range.setStart(node, start);
    range.setEnd(node, starts[index + 1] ?? node.length);
    mark(range);
    return true;
  };
  const option = (value: string, label: string) => {
    const item = document.createElement("option");
    item.value = value;
    item.textContent = label;
    return item;
  };
  const sides = (preferred = "after") => {
    const selected = snapshot?.files[Number(file.value)];
    side.replaceChildren();
    for (const name of ["after", "before"] as const) {
      if (selected?.lines.some(line => line[name] !== null)) side.append(option(name, name === "after" ? "After" : "Before"));
    }
    if (Array.from(side.options).some(item => item.value === preferred)) side.value = preferred;
    side.disabled = side.options.length < 2;
  };
  input.oninput = () => { show(); };
  file.onchange = () => {
    if (!current()) return;
    sides(side.value);
    show();
  };
  side.onchange = () => { show(); };
  close.onclick = cancel;
  bar.addEventListener("focusout", event => {
    if (bar.hidden || !document.hasFocus() || (event.relatedTarget instanceof Node && bar.contains(event.relatedTarget))) return;
    discard();
  });
  // Commit before a summary's native toggle or any other outside pointer action.
  document.addEventListener("pointerdown", event => {
    if (!bar.hidden && event.target instanceof Node && !bar.contains(event.target)) discard();
  }, true);
  bar.onkeydown = event => {
    if (event.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape") cancel();
    else if (event.key === "Enter" && event.target === input) {
      if (show()) {
        const target = view;
        if (snapshot) unmark();
        hide();
        target.focus({ preventScroll: true });
      } else if (!bar.hidden && !input.ariaInvalid) {
        message(snapshot ? "Enter a positive whole file line number" : "Enter a valid whole line number");
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  for (const target of [source, preview]) {
    target.addEventListener("pointerdown", unmark);
    target.addEventListener("blur", unmark);
  }
  panel.addEventListener("keydown", event => {
    if (event.code !== "KeyL" || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey
      || event.isComposing || event.defaultPrevented || document.querySelector("dialog[open], :popover-open")) return;
    if (!bar.hidden) current();
    const target = document.activeElement;
    const rendered = preview.checkVisibility() ? diffLocations(preview) : undefined;
    const active = source.checkVisibility() ? source : rendered ? preview : undefined;
    if (!active || event.target !== target || (target !== active && !bar.contains(target)
      && !(rendered && target instanceof Node && preview.contains(target))
      && !(find.inFile() && target?.closest("#find")))) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (bar.hidden) {
      if (find.inFile()) find.close();
      view = active;
      top = view.scrollTop;
      left = view.scrollLeft;
      snapshot = active === preview ? rendered : undefined;
      unmark();
      input.setAttribute("aria-controls", active.id);
      controls.hidden = !snapshot;
      if (snapshot) {
        file.replaceChildren(...snapshot.files.map((item, index) => {
          const duplicates = snapshot?.files.filter(other => other.name === item.name) ?? [];
          const occurrence = duplicates.indexOf(item) + 1;
          return option(index.toString(), item.name + (duplicates.length > 1 ? " (" + occurrence.toString() + " of " + duplicates.length.toString() + ")" : ""));
        }));
        const focused = snapshot.files.findIndex(item => item.disclosure.contains(target));
        file.value = Math.max(0, focused).toString();
        fileLabel.hidden = snapshot.files.length === 1;
        sides();
        count.textContent = "Patch lines only";
      } else {
        const breaks = /\r\n?|\n/gu;
        starts = [0];
        while (breaks.test(source.textContent)) starts.push(breaks.lastIndex);
        count.textContent = "1–" + starts.length.toString();
      }
      bar.hidden = false;
    }
    input.focus({ preventScroll: true });
    input.select();
  });
  return discard;
}
