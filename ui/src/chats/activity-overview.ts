// Scope: Activity overview modal dialog, bell badge count, typed activity row filtering, and taskbar attention sync.
// Excludes: Authoritative turn state (turns/turn-controller.ts) and revision-bound read-state storage (read-state.ts).
import type { Chat } from "./chat";
import { element } from "../shell/element";
import type { Pending } from "../turns/pending-turn";
import type { TaskbarAttention } from "../protocol";
import type { ReadStates } from "./read-state";
import { windowAttention } from "../shell/window-attention";

type Live = Pick<Pending, "key" | "chat" | "review" | "stopping">;
export type ActivityRow = { chat: Chat; label: string; unread: boolean; waiting: boolean; outcome: Chat["lastOutcome"] };
type Filter = "all" | "approval" | "unread" | "failures";

export function filterActivity(items: readonly ActivityRow[], query: string, filter: Filter): ActivityRow[] {
  const text = query.trim().toLocaleLowerCase();
  return items.filter(item => (filter === "all" || (filter === "approval" ? item.waiting
    : filter === "failures" ? item.unread && (item.outcome === "Failed" || item.outcome === "Interrupted") : item.unread))
    && (!text || (item.chat.button.textContent || "New chat").toLocaleLowerCase().includes(text)));
}

// Execution and review state come from the controller, never transcript text.
export function activityRows(chats: readonly Chat[], live: readonly Live[], online: boolean): ActivityRow[] {
  const turns = new Map(live.map(turn => [turn.chat.id, turn]));
  return chats.flatMap(chat => {
    const turn = turns.get(chat.id);
    const unread = chat.button.classList.contains("unread");
    if (!turn && !unread) return [];
    const waiting = !!turn?.review && !turn.stopping;
    const state = turn
      ? (turn.stopping ? "Stopping" : waiting ? "Needs approval" : "Running")
      : (chat.lastOutcome ?? "Unread");
    const label = turn && !online ? "Reconnecting · " + state : state;
    return [{ chat, label, unread, waiting, outcome: turn ? undefined : chat.lastOutcome }];
  }).sort((a, b) => Number(b.waiting) - Number(a.waiting));
}

// This synchronous snapshot is the read cutoff. Future events can mark unread again.
export function readActivity(chats: readonly Chat[], readStates: Pick<ReadStates, "captureRead">): void {
  readStates.captureRead(chats.map(chat => chat.id)).run();
}

export function activityOverview(
  snapshot: () => { chats: readonly Chat[]; live: readonly Live[]; online: boolean; taskbarAttention: TaskbarAttention },
  select: (chat: Chat) => void,
  readStates: Pick<ReadStates, "captureRead">,
): { sync: () => void; toggle: () => void; isOpen: () => boolean } {
  const dialog = element("activity-overview", HTMLDialogElement);
  const bell = element("activity-toggle", HTMLButtonElement);
  const rows = element("activity-rows", HTMLUListElement);
  const empty = element("activity-empty", HTMLElement);
  const read = element("activity-read", HTMLButtonElement);
  const count = element("activity-count", HTMLElement);
  const close = element("close-activity", HTMLButtonElement);
  const filters = document.createElement("div");
  filters.className = "activity-filters";
  const query = document.createElement("input");
  query.id = "activity-query";
  query.type = "search";
  query.placeholder = "Search chat titles";
  query.autocomplete = "off";
  const queryLabel = document.createElement("label");
  queryLabel.htmlFor = query.id;
  queryLabel.textContent = "Search activity";
  const filter = document.createElement("select");
  filter.id = "activity-filter";
  const filterLabel = document.createElement("label");
  filterLabel.htmlFor = filter.id;
  filterLabel.textContent = "Show";
  for (const [value, title] of [["all", "All activity"], ["approval", "Needs approval"], ["unread", "Unread"],
    ["failures", "Unread failures"]] as const) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = title;
    filter.append(option);
  }
  queryLabel.append(query);
  filterLabel.append(filter);
  filters.append(queryLabel, filterLabel);
  const help = document.createElement("p");
  help.id = "activity-filter-help";
  help.className = "activity-help";
  help.textContent = "Unread failed or interrupted results. An interrupted request may have completed. Reading a chat removes it from this list.";
  const readHelp = document.createElement("p");
  readHelp.id = "activity-read-help";
  readHelp.className = "activity-help";
  readHelp.textContent = "Mark all chats as read includes chats hidden by the search and filter.";
  read.setAttribute("aria-describedby", readHelp.id);
  read.before(filters, help, readHelp);
  read.textContent = "Mark all chats as read";
  read.title = "Includes chats hidden by the search and filter.";
  empty.role = "status";
  const noActivity = empty.textContent;
  const buttons = new Map<string, HTMLButtonElement>();
  const attention = windowAttention();
  let previous: HTMLElement | undefined;
  let restoreFocus = true;
  let composing = false;
  let handoffEnter = false;
  const currentFilter = (): Filter => filter.value === "approval" || filter.value === "unread" || filter.value === "failures"
    ? filter.value : "all";

  function sync() {
    const state = snapshot();
    attention.sync(state.live, state.online, state.taskbarAttention);
    const all = activityRows(state.chats, state.live, state.online);
    const selection = currentFilter();
    const items = filterActivity(all, query.value, selection);
    help.hidden = selection !== "failures";
    if (help.hidden) filter.removeAttribute("aria-describedby");
    else filter.setAttribute("aria-describedby", help.id);
    const unread = all.filter(item => item.unread).length;
    const waiting = all.filter(item => item.waiting).length;
    count.textContent = String(unread + all.filter(item => item.waiting && !item.unread).length);
    count.hidden = !unread && !waiting;
    bell.ariaLabel = "Activity"
      + (unread ? ", " + unread.toString() + " unread" : "")
      + (waiting ? ", " + waiting.toString() + " need approval" : "");
    read.disabled = !unread;
    empty.hidden = items.length !== 0;
    empty.textContent = selection === "failures"
      ? (query.value.trim() ? "No unread failed or interrupted chats match this search." : "No unread failed or interrupted chats.")
      : all.length ? "No chats match this search and filter." : noActivity;
    const focused = document.activeElement;
    const oldIndex = Array.from(rows.children).findIndex(row => row.contains(focused));
    for (const [id, button] of buttons) {
      if (!items.some(item => item.chat.id === id)) {
        button.parentElement?.remove();
        buttons.delete(id);
      }
    }
    for (const [index, item] of items.entries()) {
      let button = buttons.get(item.chat.id);
      if (!button) {
        const row = document.createElement("li");
        button = document.createElement("button");
        button.type = "button";
        button.dataset.chat = item.chat.id;
        button.append(document.createElement("strong"), document.createElement("span"));
        button.onclick = () => {
          if (!dialog.open || !button?.isConnected || !rows.contains(button)
            || !snapshot().chats.includes(item.chat)) {
            sync();
            return;
          }
          restoreFocus = false;
          dialog.close();
          select(item.chat);
        };
        row.append(button);
        rows.append(row);
        buttons.set(item.chat.id, button);
      }
      const title = item.chat.button.textContent || "New chat";
      const detail = item.label + (item.unread && item.label !== "Unread" ? " · Unread" : "");
      if (button.firstChild && button.firstChild.textContent !== title) button.firstChild.textContent = title;
      if (button.lastChild && button.lastChild.textContent !== detail) button.lastChild.textContent = detail;
      button.toggleAttribute("data-unread", item.unread);
      button.toggleAttribute("data-waiting", item.waiting);
      const row = button.parentElement;
      if (row && rows.children[index] !== row) {
        const focused = document.activeElement;
        rows.insertBefore(row, rows.children[index] ?? null);
        if (focused instanceof HTMLElement && row.contains(focused)) focused.focus({ preventScroll: true });
      }
    }
    if (dialog.open && oldIndex >= 0 && focused instanceof HTMLElement && !rows.contains(focused)) {
      const next = rows.children[Math.min(oldIndex, rows.children.length - 1)]?.querySelector("button");
      if (next) next.focus();
      else query.focus();
    }
  }
  function toggle() {
    if (dialog.open) {
      dialog.close();
      return;
    }
    if (document.querySelector("dialog[open]")) return;
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    restoreFocus = true;
    composing = false;
    sync();
    dialog.showModal();
    query.focus();
    bell.setAttribute("aria-expanded", "true");
  }
  dialog.onclose = () => {
    composing = false;
    bell.setAttribute("aria-expanded", "false");
    if (restoreFocus && previous?.isConnected) previous.focus({ preventScroll: true });
  };
  close.onclick = () => { dialog.close(); };
  bell.onclick = toggle;
  read.onclick = () => {
    readActivity(snapshot().chats, readStates);
    sync();
  };
  query.oninput = sync;
  filter.onchange = sync;
  query.addEventListener("compositionstart", () => { composing = true; });
  query.addEventListener("compositionend", () => { composing = false; });
  dialog.oncancel = event => { if (composing) event.preventDefault(); };
  dialog.addEventListener("keydown", event => {
    if (event.defaultPrevented) return;
    const target = event.target;
    const item = target instanceof HTMLButtonElement && rows.contains(target) ? target : undefined;
    if (target !== query && !item) return;
    if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.isComposing && !composing) dialog.close();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (item && !event.isComposing && !composing && !event.repeat
        && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
        handoffEnter = true;
        item.click();
      }
      return;
    }
    if (event.isComposing || composing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const choices = Array.from(rows.querySelectorAll("button"));
    const index = item ? choices.indexOf(item) : -1;
    let next: HTMLButtonElement | HTMLInputElement | undefined;
    if (event.key === "ArrowDown") next = choices[Math.min(index + 1, choices.length - 1)];
    else if (event.key === "ArrowUp") next = index <= 0 ? (item ? query : choices.at(-1)) : choices[index - 1];
    else if (item && event.key === "Home") next = choices[0];
    else if (item && event.key === "End") next = choices.at(-1);
    else return;
    event.preventDefault();
    next?.focus();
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
  // Sidebar menus already own unread changes. Observe their rendering without
  // introducing another unread store or intercepting their actions.
  new MutationObserver(sync).observe(element("sidebar", HTMLElement), {
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });
  return { sync, toggle, isOpen: () => dialog.open };
}
