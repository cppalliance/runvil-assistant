import type { Chat } from "./chat";
import { element } from "./element";
import type { Pending } from "./pending-turn";
import { markUnread } from "./sidebar";
import { windowAttention } from "./window-attention";

type Live = Pick<Pending, "key" | "chat" | "review" | "stopping">;
export type ActivityRow = { chat: Chat; label: string; unread: boolean; waiting: boolean };

// Execution and review state come from the controller, never transcript text.
export function activityRows(chats: readonly Chat[], live: readonly Live[], online: boolean): ActivityRow[] {
  const turns = new Map(live.map(turn => [turn.chat.id, turn]));
  return chats.flatMap(chat => {
    const turn = turns.get(chat.id);
    const unread = chat.button.classList.contains("unread");
    if (!turn && !unread) return [];
    const waiting = !!turn?.review && !turn.stopping;
    const state = turn ? turn.stopping ? "Stopping" : waiting ? "Needs approval" : "Running" : chat.lastOutcome ?? "Unread";
    const label = turn && !online ? "Reconnecting · " + state : state;
    return [{ chat, label, unread, waiting }];
  }).sort((a, b) => Number(b.waiting) - Number(a.waiting));
}

// This synchronous snapshot is the read cutoff. Future events can mark unread again.
export function readActivity(chats: readonly Chat[]): void {
  const cutoff = chats.filter(chat => chat.button.classList.contains("unread"));
  for (const chat of cutoff) markUnread(chat.button, false);
}

export function activityOverview(
  snapshot: () => { chats: readonly Chat[]; live: readonly Live[]; online: boolean },
  select: (chat: Chat) => void,
): { sync: () => void; toggle: () => void; isOpen: () => boolean } {
  const dialog = element("activity-overview", HTMLDialogElement);
  const bell = element("activity-toggle", HTMLButtonElement);
  const rows = element("activity-rows", HTMLUListElement);
  const empty = element("activity-empty", HTMLElement);
  const read = element("activity-read", HTMLButtonElement);
  const count = element("activity-count", HTMLElement);
  const close = element("close-activity", HTMLButtonElement);
  const buttons = new Map<string, HTMLButtonElement>();
  const attention = windowAttention();
  let previous: HTMLElement | undefined;
  let restoreFocus = true;

  function sync() {
    const state = snapshot();
    attention.sync(state.live, state.online);
    const items = activityRows(state.chats, state.live, state.online);
    const unread = items.filter(item => item.unread).length;
    const waiting = items.filter(item => item.waiting).length;
    count.textContent = String(unread + items.filter(item => item.waiting && !item.unread).length);
    count.hidden = !unread && !waiting;
    bell.ariaLabel = "Activity" + (unread ? ", " + unread.toString() + " unread" : "") + (waiting ? ", " + waiting.toString() + " need approval" : "");
    read.disabled = !unread;
    empty.hidden = items.length !== 0;
    for (const [id, button] of buttons) {
      if (!items.some(item => item.chat.id === id)) {
        if (button === document.activeElement) close.focus();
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
          if (!snapshot().chats.includes(item.chat)) { sync(); return; }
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
  }
  function toggle() {
    if (dialog.open) { dialog.close(); return; }
    if (document.querySelector("dialog[open]")) return;
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    restoreFocus = true;
    sync();
    dialog.showModal();
    bell.setAttribute("aria-expanded", "true");
  }
  dialog.onclose = () => {
    bell.setAttribute("aria-expanded", "false");
    if (restoreFocus && previous?.isConnected) previous.focus({ preventScroll: true });
  };
  close.onclick = () => { dialog.close(); };
  bell.onclick = toggle;
  read.onclick = () => { readActivity(snapshot().chats); sync(); };
  // Sidebar menus already own unread changes. Observe their rendering without
  // introducing another unread store or intercepting their actions.
  new MutationObserver(sync).observe(element("sidebar", HTMLElement), { subtree: true, attributes: true, attributeFilter: ["class"] });
  return { sync, toggle, isOpen: () => dialog.open };
}
