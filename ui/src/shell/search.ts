// Scope: Shared searchable listbox filtering, active-descendant keyboard/pointer selection, and preview notification.
// Excludes: Dialog open/close lifecycles and domain-specific search ranking (chats/chat-search.ts, models/model-catalog.ts).
type Entry = {
  title: string;
  // Search metadata; not rendered.
  detail?: string;
  // Visible secondary text below the title.
  caption?: string;
  choose: () => void;
  preview?: () => void;
};

// Opening a picker resets its query. Narrowing its entries can preserve the
// user's current text while rebuilding matches and keyboard selection together.
// Highlight notifications never choose or preview. The reported operation belongs
// to that exact result, so retaining it cannot retarget a replacement result.
export function searchResults<T extends Entry = Entry>(
  input: HTMLInputElement,
  results: HTMLElement,
  empty: HTMLElement,
  match: (entry: T, query: string) => Entry | readonly Entry[] | undefined = (entry, query) => {
    const matchesTitle = entry.title.toLocaleLowerCase().includes(query);
    const matchesDetail = entry.detail?.toLocaleLowerCase().includes(query);
    return matchesTitle || matchesDetail ? entry : undefined;
  },
  previewChanged?: (preview: (() => void) | undefined) => void,
): (entries: T[], options?: { preserveQuery?: boolean }) => void {
  let items: T[] = [];
  let matches: Entry[] = [];
  let current = -1;
  let generation = 0;

  function highlight(index: number, scroll: boolean) {
    results.children.item(current)?.setAttribute("aria-selected", "false");
    current = index;
    const row = results.children.item(index);
    if (!row) {
      input.removeAttribute("aria-activedescendant");
      previewChanged?.(undefined);
      return;
    }
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    if (scroll) row.scrollIntoView({ block: "nearest" });
    previewChanged?.(matches[index]?.preview);
  }

  function choose(index: number) {
    const entry = matches[index];
    if (!entry) return;
    entry.choose();
  }

  function filter() {
    const render = ++generation;
    const query = input.value.trim().toLocaleLowerCase();
    matches = items.flatMap(item => match(item, query) ?? []);
    current = -1;
    results.replaceChildren();
    empty.hidden = matches.length !== 0;
    matches.forEach((item, index) => {
      const option = document.createElement("div");
      option.id = results.id + "-" + index.toString();
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.textContent = item.title;
      if (item.caption) {
        const caption = document.createElement("small");
        caption.textContent = item.caption;
        option.append(caption);
      }
      const live = () => render === generation && results.children.item(index) === option;
      option.onpointermove = () => {
        if (live() && current !== index) highlight(index, false);
      };
      option.onmousedown = event => {
        event.preventDefault();
      };
      option.onclick = () => {
        if (live()) item.choose();
      };
      results.append(option);
    });
    highlight(matches.length ? 0 : -1, true);
  }

  input.oninput = filter;
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      choose(current);
      return;
    }
    if (!matches.length || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const delta = event.key === "ArrowUp" ? -1 : 1;
    highlight((current + matches.length + delta) % matches.length, true);
  };
  return (entries, { preserveQuery = false } = {}) => {
    items = entries;
    if (!preserveQuery) input.value = "";
    filter();
  };
}
