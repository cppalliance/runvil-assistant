// Scope: Window-local chat visit history and identity-bound Back/Forward offers.
// Excludes: Draft selection, transcript positioning, archive restoration, and host persistence.
import type { Chat, Workspace } from "./chat";

export type ChatVisitAction = { readonly id: string; readonly title: string; run: () => void };

/** Record before and after normal selection, and after allocating a draft chat.
 * Initial hydration seeds only the current view. Repeated observations do not
 * add visits. Traversal suppresses records until normal selection returns. */
export function chatNavigation(
  workspace: Pick<Workspace, "active" | "chats" | "project">,
  available: (chat: Chat) => boolean,
  select: (chat: Chat) => void,
  blocked: () => boolean,
): { record: () => void; back: () => ChatVisitAction | undefined; forward: () => ChatVisitAction | undefined } {
  const visits: Chat[] = [];
  let cursor = -1, generation = 0, traversing = false;
  let observed: Chat | undefined;
  let project: string | null = null;
  const usable = (chat: Chat) => workspace.chats.includes(chat) && available(chat);
  function record() {
    if (traversing || (observed === workspace.active && project === workspace.project)) return;
    observed = workspace.active;
    project = workspace.project;
    generation++;
    if (!observed || !workspace.chats.includes(observed)) return;
    if (visits[cursor] === observed) return;
    visits.splice(cursor + 1);
    visits.push(observed);
    if (visits.length > 100) visits.shift();
    cursor = visits.length - 1;
  }
  function offer(direction: -1 | 1): ChatVisitAction | undefined {
    record();
    let index = cursor + direction;
    // An unallocated New Chat view has no history entry of its own.
    if (!workspace.active) {
      if (direction === 1) return;
      index = cursor;
    }
    while (index >= 0 && index < visits.length) {
      const candidate = visits[index];
      if (candidate && candidate !== workspace.active && usable(candidate)) break;
      index += direction;
    }
    const target = visits[index];
    if (!target) return;
    const attempt = generation, from = workspace.active, fromProject = workspace.project;
    return {
      id: `chat-history:${String(attempt)}:${String(index)}:${String(direction)}`,
      title: (direction === -1 ? "Back" : "Forward") + " in chat history: " + (target.button.textContent || "New chat"),
      run() {
        if (traversing || blocked() || generation !== attempt || workspace.active !== from
          || workspace.project !== fromProject || !usable(target)) return;
        traversing = true;
        try { select(target); }
        finally { traversing = false; }
        if (workspace.active !== target || !usable(target)) return;
        cursor = index;
        observed = target;
        project = workspace.project;
        generation++;
      },
    };
  }
  return { record, back: () => offer(-1), forward: () => offer(1) };
}
