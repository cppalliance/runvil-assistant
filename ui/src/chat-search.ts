import { conversationMatch } from "./conversation-copy";
import { searchResults } from "./search";
import { searchReturn, type SearchReturnAction, type SearchTarget } from "./search-return";

type ChatEntry = SearchTarget & {
  project: { id: string; name: string } | null;
};

// Loaded transcript sources belong to the chat. Search reads them on demand.
export function chatSearch(
  dialog: HTMLDialogElement, input: HTMLInputElement, results: HTMLElement, empty: HTMLElement,
  entries: () => ChatEntry[], editor: HTMLTextAreaElement,
): { open: () => void; returnAction: () => SearchReturnAction | undefined } {
  const project = dialog.querySelector<HTMLSelectElement>("#search-project");
  if (!project) throw new Error("Missing chat search project filter");
  let opened: ChatEntry[] = [];
  let selected: (() => void) | undefined;
  let composing = false;
  let handoffEnter = false;
  const returning = searchReturn(editor, entries);
  let visit = returning.begin();
  const footer = document.createElement("div"), back = document.createElement("button");
  footer.className = "chat-search-project";
  back.type = "button";
  footer.append(back);
  dialog.append(footer);
  back.onkeydown = event => {
    if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing || composing)) {
      event.preventDefault(); event.stopImmediatePropagation();
    } else if (event.key === "Enter") handoffEnter = true;
  };
  const populate = searchResults<ChatEntry>(input, results, empty, (entry, query) => {
    const hit = query ? conversationMatch(entry.body, query) : undefined;
    if (query && !hit && !entry.title.toLocaleLowerCase().includes(query)
      && !entry.draft.toLocaleLowerCase().includes(query)) return;
    return {
      title: entry.title, caption: [entry.archived ? "Archived · Restore and open" : "",
        entry.project?.name ?? "No project", hit?.excerpt].filter(Boolean).join(" · "),
      choose() {
        if (!dialog.open || composing) return;
        selected = () => { visit(entry, accepted => { entry.choose(hit?.row, accepted); }); };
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
  const open = () => {
    if (document.querySelector("dialog[open]")) return;
    selected = undefined;
    composing = false;
    handoffEnter = false;
    opened = entries();
    visit = returning.begin();
    const opening = visit;
    const action = returning.action();
    footer.hidden = !action;
    back.textContent = action ? "Return to " + action.title : "";
    back.onclick = () => {
      if (!dialog.open || composing || !action || visit !== opening) return;
      selected = action.run;
      dialog.close();
    };
    const projects = new Map(opened.flatMap(entry => entry.project ? [[entry.project.id, entry.project.name] as const] : []));
    project.replaceChildren(option("", "All projects"), option("null", "No project"),
      ...Array.from(projects).sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => option(JSON.stringify(id), name)));
    project.value = "";
    dialog.showModal();
    input.focus();
    populate(opened);
  };
  return { open, returnAction: returning.action };
}
