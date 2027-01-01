// Scope: Chat search results, project filter, turn preview, and single-excursion Return origin tracking.
// Excludes: Search session modal and focus ownership, generic listbox mechanics, and transcript text extraction.
import { conversationMatches, turnMessages } from "../transcript/conversation-copy";
import { searchResults } from "../shell/search";
import type { SearchView, SearchVisit } from "../shell/search-session";

export type SearchTarget = {
  // The actual chat object, shared across freshly constructed picker entries.
  identity: object;
  current: boolean;
  title: string;
  draft: string;
  body: HTMLElement;
  archived?: boolean;
  // Acknowledge only actual selection, never merely a restoration request.
  choose: (row?: Element, selected?: () => void) => void;
};

export type SearchReturnAction = { title: string; run: () => void };

// One excursion through search results, never a history stack. Selection
// success owns admission; failed archive restoration creates no return target.
export function searchReturn(editor: HTMLTextAreaElement, entries: () => SearchTarget[]): {
  begin: () => (destination: SearchTarget, choose: (selected: () => void) => void) => void;
  action: () => SearchReturnAction | undefined;
} {
  type Origin = {
    identity: object;
    text: string;
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
    scroll: number;
  };
  let origin: Origin | undefined;
  let destination: object | undefined;
  let generation = 0;
  const current = () => entries().find(entry => entry.current);

  function available() {
    const found = entries().find(entry => entry.identity === origin?.identity);
    if (!found) origin = undefined;
    return found && !found.archived ? found : undefined;
  }

  return {
    begin() {
      const attempt = ++generation;
      const source = current();
      const captured = source && !source.archived ? {
        identity: source.identity,
        text: editor.value,
        start: editor.selectionStart,
        end: editor.selectionEnd,
        direction: editor.selectionDirection,
        scroll: source.body.parentElement?.scrollTop ?? 0,
      } : undefined;
      const continuing = !!origin && !!source && source.identity === destination && source.identity !== origin.identity;
      return (target, choose) => {
        if (generation !== attempt) return;
        let accepted = false;
        choose(() => {
          if (accepted || generation !== attempt || current()?.identity !== target.identity) return;
          accepted = true;
          if (!captured || target.identity === captured.identity) return;
          const live = entries().find(entry => entry.identity === captured.identity);
          if (!live || live.archived) return;
          if (!continuing || !origin) origin = captured;
          destination = target.identity;
        });
      };
    },
    action() {
      const target = available();
      const from = current()?.identity;
      const saved = origin;
      if (!target || !saved || from === saved.identity) return;
      const attempt = generation;
      return {
        title: target.title,
        run() {
          if (generation !== attempt || origin !== saved || current()?.identity !== from) return;
          const live = available();
          if (!live || live.identity !== saved.identity) return;
          origin = destination = undefined;
          const returning = ++generation;
          let restored = false;
          live.choose(undefined, () => {
            if (restored || generation !== returning || current()?.identity !== saved.identity
              || document.activeElement !== editor) return;
            restored = true;
            const parent = live.body.parentElement;
            if (parent) parent.scrollTop = saved.scroll;
            if (editor.value === saved.text) editor.setSelectionRange(saved.start, saved.end, saved.direction);
          });
        },
      };
    },
  };
}

type ChatEntry = SearchTarget & {
  project: { id: string; name: string } | null;
};

// Loaded transcript sources belong to the chat. Search reads them on demand.
export function chatSearch(
  dialog: HTMLDialogElement,
  input: HTMLInputElement,
  results: HTMLElement,
  empty: HTMLElement,
  entries: () => ChatEntry[],
  editor: HTMLTextAreaElement,
): { view: SearchView; returnAction: () => SearchReturnAction | undefined } {
  const project = dialog.querySelector<HTMLSelectElement>("#search-project");
  if (!project) throw new Error("Missing chat search project filter");
  let opened: ChatEntry[] = [];
  let activation: SearchVisit | undefined;
  let projectFilter = "";
  let projectUnavailable = false;
  let previewOpen = false;
  let currentPreview: (() => void) | undefined;
  const returning = searchReturn(editor, entries);
  let visit: ReturnType<typeof returning.begin>;
  const footer = document.createElement("div");
  const back = document.createElement("button");
  footer.className = "chat-search-project";
  back.type = "button";
  footer.append(back);
  dialog.append(footer);
  const controls = document.createElement("div");
  const toggle = document.createElement("button");
  const preview = document.createElement("section");
  const previewStatus = document.createElement("p");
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

  function showPreview(
    title: string,
    turn: number,
    archived: boolean | undefined,
    messages: NonNullable<ReturnType<typeof turnMessages>>,
  ) {
    const heading = document.createElement("h2");
    heading.textContent = title + " · Turn " + turn.toString() + (archived ? " · Archived" : "");
    preview.replaceChildren(heading);
    const message = (label: string, text: string) => {
      const name = document.createElement("h3");
      const content = document.createElement("div");
      name.textContent = label;
      content.className = "chat-search-preview-message";
      content.textContent = text;
      preview.append(name, content);
    };
    messages.prompts.forEach((text, index) => {
      message(index ? "Sent follow-up" : "Sent message", text);
    });
    message("Completed reply", messages.reply || "No completed reply text.");
  }

  refreshPreviewControls();
  previewStatus.hidden = true;

  function live(entry: ChatEntry, row?: Element) {
    const current = entries().find(candidate => candidate.identity === entry.identity);
    // Inactive chats retain detached bodies. Membership, not connection, owns the hit.
    return current
      && (!row || (current.body === entry.body && [...current.body.children].includes(row))) ? current : undefined;
  }

  const populate = searchResults<ChatEntry>(input, results, empty, (entry, query) => {
    const hits = conversationMatches(entry.body, query);
    if (query && !hits.length && !entry.title.toLocaleLowerCase().includes(query)
      && !entry.draft.toLocaleLowerCase().includes(query)) return;
    const result = (hit?: ReturnType<typeof conversationMatches>[number]) => ({
      title: entry.title,
      caption: [
        hit ? "Turn " + hit.turn.toString() : "",
        entry.archived ? "Archived · Restore and open" : "",
        entry.project?.name ?? "No project",
        hit?.excerpt,
      ].filter(Boolean).join(" · "),
      preview: hit ? () => {
        if (!activation?.current() || !opened.includes(entry)) return;
        const current = live(entry, hit.row);
        const messages = current && turnMessages(hit.row);
        if (!messages) {
          recoverUnavailablePreview();
          return;
        }
        showPreview(current.title, hit.turn, current.archived, messages);
      } : undefined,
      choose() {
        if (!activation?.current() || !opened.includes(entry)) return;
        if (!live(entry, hit?.row)) {
          if (previewOpen) recoverUnavailablePreview();
          else {
            opened = entries();
            showResults();
          }
          return;
        }
        const opening = visit;
        activation.finish(() => {
          const current = live(entry, hit?.row);
          if (!current || visit !== opening) return;
          opening(current, accepted => { current.choose(hit?.row, accepted); });
        });
      },
    });
    return hits.length ? hits.map(result) : result();
  }, action => {
    currentPreview = action;
    refreshPreviewControls();
    if (previewOpen) showCurrentPreview();
  });

  const showResults = () => {
    const filtered = projectUnavailable ? [] : opened.filter(entry => !project.value || JSON.stringify(entry.project?.id ?? null) === project.value);
    populate(filtered, { preserveQuery: true });
  };
  const option = (value: string, name: string) => {
    const item = document.createElement("option");
    item.value = value;
    item.textContent = name;
    return item;
  };
  const refreshProjects = () => {
    const projects = new Map(opened.flatMap(entry => entry.project ? [[entry.project.id, entry.project.name] as const] : []));
    if (projectFilter && projectFilter !== "null"
      && !Array.from(projects.keys()).some(id => JSON.stringify(id) === projectFilter)) projectUnavailable = true;
    const projectOptions = Array.from(projects)
      .filter(([id]) => !projectUnavailable || JSON.stringify(id) !== projectFilter)
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([id, name]) => option(JSON.stringify(id), name));
    if (projectUnavailable) {
      const unavailable = option(projectFilter, "Unavailable project");
      unavailable.disabled = true;
      projectOptions.push(unavailable);
    }
    project.replaceChildren(option("", "All projects"), option("null", "No project"), ...projectOptions);
    project.value = projectFilter;
  };
  project.onchange = () => {
    if (!activation?.current()) return;
    projectFilter = project.value;
    projectUnavailable = false;
    refreshProjects();
    showResults();
  };
  const view: SearchView = {
    dialog,
    input,
    begin() {
      projectFilter = "";
      projectUnavailable = false;
      visit = returning.begin();
    },
    enter(opening) {
      activation = opening;
      toggle.onclick = () => {
        if (!opening.current()) return;
        previewOpen = !previewOpen;
        refreshPreviewControls();
        if (previewOpen) showCurrentPreview();
      };
      previewOpen = false;
      previewStatus.hidden = true;
      opened = entries();
      const action = returning.action();
      footer.hidden = !action;
      back.textContent = action ? "Return to " + action.title : "";
      back.onclick = () => {
        if (!opening.current() || !action) return;
        opening.finish(action.run);
      };
      refreshProjects();
      showResults();
    },
    leave() {
      activation = undefined;
      opened = [];
      previewOpen = false;
      currentPreview = undefined;
      preview.replaceChildren();
      previewStatus.hidden = true;
      populate([], { preserveQuery: true });
      refreshPreviewControls();
      project.replaceChildren();
    },
  };
  return { view, returnAction: returning.action };
}
