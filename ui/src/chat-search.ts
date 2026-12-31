import { conversationMatch } from "./conversation-copy";
import { searchResults } from "./search";

type ChatEntry = {
  title: string;
  draft: string;
  body: HTMLElement;
  project: { id: string; name: string } | null;
  archived?: boolean;
  choose: (row?: Element) => void;
};

// Loaded transcript sources belong to the chat. Search reads them on demand.
export function chatSearch(
  dialog: HTMLDialogElement, input: HTMLInputElement, results: HTMLElement, empty: HTMLElement,
  entries: () => ChatEntry[],
): () => void {
  const project = dialog.querySelector<HTMLSelectElement>("#search-project");
  if (!project) throw new Error("Missing chat search project filter");
  let opened: ChatEntry[] = [];
  let selected: (() => void) | undefined;
  let composing = false;
  let handoffEnter = false;
  const populate = searchResults<ChatEntry>(input, results, empty, (entry, query) => {
    const hit = query ? conversationMatch(entry.body, query) : undefined;
    if (query && !hit && !entry.title.toLocaleLowerCase().includes(query)
      && !entry.draft.toLocaleLowerCase().includes(query)) return;
    return {
      title: entry.title, caption: [entry.archived ? "Archived · Restore and open" : "",
        entry.project?.name ?? "No project", hit?.excerpt].filter(Boolean).join(" · "),
      choose() {
        if (!dialog.open || composing) return;
        selected = () => { entry.choose(hit?.row); };
        dialog.close();
      },
    };
  });
  const option = (value: string, name: string) => {
    const item = document.createElement("option");
    item.value = value; item.textContent = name;
    return item;
  };
  project.onchange = () => {
    if (!dialog.open) return;
    populate(opened.filter(entry => !project.value || JSON.stringify(entry.project?.id ?? null) === project.value), { preserveQuery: true });
  };
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; });
  input.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (event.repeat || composing) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else handoffEnter = true;
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) handoffEnter = false;
    else if (handoffEnter && !dialog.open) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => { if (event.key === "Enter") handoffEnter = false; }, true);
  dialog.oncancel = event => { if (composing) event.preventDefault(); };
  dialog.onclose = () => {
    if (dialog.open) return;
    const choose = selected;
    selected = undefined;
    populate([]);
    opened = [];
    project.replaceChildren();
    choose?.();
  };
  return () => {
    if (document.querySelector("dialog[open]")) return;
    selected = undefined;
    composing = false;
    handoffEnter = false;
    opened = entries();
    const projects = new Map(opened.flatMap(entry => entry.project ? [[entry.project.id, entry.project.name] as const] : []));
    project.replaceChildren(option("", "All projects"), option("null", "No project"),
      ...Array.from(projects).sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => option(JSON.stringify(id), name)));
    project.value = "";
    dialog.showModal();
    input.focus();
    populate(opened);
  };
}
