import { conversationMatches, turnMessages } from "../transcript/conversation-copy";
import { searchResults } from "../shell/search";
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
  let previewOpen = false;
  let currentPreview: (() => void) | undefined;
  const returning = searchReturn(editor, entries);
  let visit = returning.begin();
  const footer = document.createElement("div"), back = document.createElement("button");
  footer.className = "chat-search-project";
  back.type = "button";
  footer.append(back);
  dialog.append(footer);
  const controls = document.createElement("div"), toggle = document.createElement("button");
  const preview = document.createElement("section"), previewStatus = document.createElement("p");
  controls.className = "chat-search-project";
  toggle.type = "button";
  toggle.setAttribute("aria-controls", "chat-search-preview");
  preview.id = "chat-search-preview";
  preview.className = "chat-search-preview";
  preview.setAttribute("aria-label", "Matching turn preview");
  preview.tabIndex = 0;
  previewStatus.className = "chat-search-preview-status";
  previewStatus.setAttribute("role", "status");
  controls.append(toggle);
  dialog.append(controls, previewStatus, preview);
  function refreshPreviewControls() {
    toggle.textContent = previewOpen ? "Hide preview" : "Show preview";
    toggle.setAttribute("aria-expanded", String(previewOpen));
    preview.hidden = !previewOpen;
  }
  function showCurrentPreview() {
    previewStatus.hidden = true;
    if (currentPreview) currentPreview();
    else preview.textContent = "Select a matching turn to preview.";
  }
  function recoverUnavailablePreview() {
    previewOpen = false;
    refreshPreviewControls();
    preview.replaceChildren();
    previewStatus.textContent = "This turn is no longer available.";
    previewStatus.hidden = false;
    opened = entries();
    showResults();
  }
  function showPreview(title: string, turn: number, archived: boolean | undefined,
    messages: NonNullable<ReturnType<typeof turnMessages>>) {
    const heading = document.createElement("h2");
    heading.textContent = title + " · Turn " + turn.toString() + (archived ? " · Archived" : "");
    preview.replaceChildren(heading);
    const message = (label: string, text: string) => {
      const name = document.createElement("h3"), content = document.createElement("div");
      name.textContent = label;
      content.className = "chat-search-preview-message";
      content.textContent = text;
      preview.append(name, content);
    };
    messages.prompts.forEach((text, index) => { message(index ? "Sent follow-up" : "Sent message", text); });
    message("Completed reply", messages.reply || "No completed reply text.");
  }
  toggle.onclick = () => {
    if (!dialog.open || composing) return;
    previewOpen = !previewOpen;
    refreshPreviewControls();
    if (previewOpen) showCurrentPreview();
  };
  toggle.onkeydown = event => {
    if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing || composing)) event.preventDefault();
  };
  refreshPreviewControls();
  previewStatus.hidden = true;
  back.onkeydown = event => {
    if ((event.key === "Enter" || event.key === " ") && (event.repeat || event.isComposing || composing)) {
      event.preventDefault(); event.stopImmediatePropagation();
    } else if (event.key === "Enter") handoffEnter = true;
  };
  function live(entry: ChatEntry, row?: Element) {
    const current = entries().find(candidate => candidate.identity === entry.identity);
    // Inactive chats retain detached bodies. Membership, not connection, owns the hit.
    return current && opened.includes(entry)
      && (!row || (current.body === entry.body && [...current.body.children].includes(row))) ? current : undefined;
  }
  const populate = searchResults<ChatEntry>(input, results, empty, (entry, query) => {
    const hits = conversationMatches(entry.body, query);
    if (query && !hits.length && !entry.title.toLocaleLowerCase().includes(query)
      && !entry.draft.toLocaleLowerCase().includes(query)) return;
    const result = (hit?: ReturnType<typeof conversationMatches>[number]) => ({
      title: entry.title, caption: [hit ? "Turn " + hit.turn.toString() : "", entry.archived ? "Archived · Restore and open" : "",
        entry.project?.name ?? "No project", hit?.excerpt].filter(Boolean).join(" · "),
      preview: hit ? () => {
        if (!dialog.open || composing) return;
        const current = live(entry, hit.row);
        const messages = current && turnMessages(hit.row);
        if (!messages) { recoverUnavailablePreview(); return; }
        showPreview(current.title, hit.turn, current.archived, messages);
      } : undefined,
      choose() {
        if (!dialog.open || composing) return;
        if (!live(entry, hit?.row)) {
          if (previewOpen) recoverUnavailablePreview();
          else { opened = entries(); showResults(); }
          return;
        }
        const opening = visit;
        selected = () => {
          const current = live(entry, hit?.row);
          if (!current || visit !== opening) return;
          opening(current, accepted => { current.choose(hit?.row, accepted); });
        };
        dialog.close();
      },
    });
    return hits.length ? hits.map(result) : result();
  }, action => {
    currentPreview = action;
    refreshPreviewControls();
    if (previewOpen) showCurrentPreview();
  });
  const showResults = () => {
    populate(opened.filter(entry => !project.value || JSON.stringify(entry.project?.id ?? null) === project.value), { preserveQuery: true });
  };
  const option = (value: string, name: string) => {
    const item = document.createElement("option");
    item.value = value; item.textContent = name;
    return item;
  };
  project.onchange = () => {
    if (!dialog.open) return;
    showResults();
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
    previewOpen = false;
    preview.replaceChildren();
    previewStatus.hidden = true;
    populate([]);
    project.replaceChildren();
    choose?.();
    opened = [];
  };
  const open = () => {
    if (document.querySelector("dialog[open]")) return;
    selected = undefined;
    composing = false;
    handoffEnter = false;
    previewOpen = false;
    previewStatus.hidden = true;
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
