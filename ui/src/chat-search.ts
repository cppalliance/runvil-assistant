import { conversationMatch } from "./conversation-copy";
import { searchResults } from "./search";

type ChatEntry = {
  title: string;
  draft: string;
  body: HTMLElement;
  archived?: boolean;
  choose: (row?: Element) => void;
};

// Loaded transcript sources belong to the chat. Search reads them on demand.
export function chatSearch(
  dialog: HTMLDialogElement, input: HTMLInputElement, results: HTMLElement, empty: HTMLElement,
  entries: () => ChatEntry[],
): () => void {
  let selected: (() => void) | undefined;
  let composing = false;
  let handoffEnter = false;
  const populate = searchResults<ChatEntry>(input, results, empty, (entry, query) => {
    const hit = query ? conversationMatch(entry.body, query) : undefined;
    if (query && !hit && !entry.title.toLocaleLowerCase().includes(query)
      && !entry.draft.toLocaleLowerCase().includes(query)) return;
    return {
      title: entry.title, caption: [entry.archived ? "Archived · Restore and open" : "", hit?.excerpt].filter(Boolean).join(" · ") || undefined,
      choose() {
        if (!dialog.open || composing) return;
        selected = () => { entry.choose(hit?.row); };
        dialog.close();
      },
    };
  });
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
    choose?.();
  };
  return () => {
    if (document.querySelector("dialog[open]")) return;
    selected = undefined;
    composing = false;
    handoffEnter = false;
    dialog.showModal();
    input.focus();
    populate(entries());
  };
}
