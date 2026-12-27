type Entry = {
  title: string;
  detail?: string;
  caption?: string;
  choose: () => void;
};

export function chatSearch(
  dialog: HTMLDialogElement,
  input: HTMLInputElement,
  results: HTMLElement,
  empty: HTMLElement,
  entries: () => Entry[],
): () => void {
  const populate = searchResults(input, results, empty);
  dialog.onclose = () => {
    if (!dialog.open) populate([]);
  };
  return () => {
    if (dialog.open) return;
    dialog.showModal();
    input.focus();
    populate(entries().map(entry => ({
      ...entry,
      choose: () => { dialog.close(); entry.choose(); },
    })));
  };
}

export function searchResults(
  input: HTMLInputElement,
  results: HTMLElement,
  empty: HTMLElement,
): (entries: Entry[]) => void {
  let items: Entry[] = [];
  let matches: Entry[] = [];
  let current = -1;

  function highlight(index: number, scroll: boolean) {
    results.children.item(current)?.setAttribute("aria-selected", "false");
    current = index;
    const row = results.children.item(index);
    if (!row) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    if (scroll) row.scrollIntoView({ block: "nearest" });
  }

  function choose(index: number) {
    const entry = matches[index];
    if (!entry) return;
    entry.choose();
  }

  function filter() {
    const query = input.value.trim().toLocaleLowerCase();
    matches = items.filter(item =>
      item.title.toLocaleLowerCase().includes(query) ||
      item.detail?.toLocaleLowerCase().includes(query));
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
      option.onpointermove = () => {
        if (current !== index) highlight(index, false);
      };
      option.onmousedown = event => { event.preventDefault(); };
      option.onclick = () => { choose(index); };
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
  return entries => {
    items = entries;
    input.value = "";
    filter();
  };
}
