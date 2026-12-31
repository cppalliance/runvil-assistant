// Scope: Modal Bookmarked turns dialog listing window-local bookmarked rows with stale-bookmark and stale-row guards.
// Excludes: Per-turn bookmark toggle and marker rail (message-navigation.ts), Go to turn number dialog (go-to-turn.ts), and origin focus/scroll capture (navigation-origin.ts).

import { turnMessages } from "./conversation-copy";
import { element } from "../shell/element";
import { captureNavigationOrigin } from "./navigation-origin";

type Chat = { id: string; body: HTMLElement };
type Target = { row: HTMLElement; turn: number; prompt: string };
export type BookmarkedTurnsAction = { id: string; run: () => void };

// Each opening retains exact rows and conversation numbers. Choosing an entry
// navigates immediately; neither success nor cancellation edits the composer.
export function turnBookmarks(
  transcript: HTMLElement,
  host: {
    current: () => Chat | undefined;
    goTo: (row: HTMLElement, leave: () => void) => boolean;
  },
): { action: () => BookmarkedTurnsAction | undefined; sync: () => void } {
  const dialog = element("turn-bookmarks", HTMLDialogElement);
  const list = element("turn-bookmarks-list", HTMLOListElement);
  const empty = element("turn-bookmarks-empty", HTMLElement);
  const error = element("turn-bookmarks-error", HTMLElement);
  const cancel = element("turn-bookmarks-cancel", HTMLButtonElement);
  let snapshot: { chat: Chat; restore: () => void } | undefined;
  const entries = new Map<HTMLButtonElement, Target>();
  const held = new Set<string>();
  let composing = false;

  function targets(chat: Chat): Target[] {
    let turn = 0;
    return Array.from(chat.body.children).flatMap(row => {
      const messages = turnMessages(row);
      if (!(row instanceof HTMLElement) || !messages) return [];
      turn++;
      return row.hasAttribute("data-bookmarked")
        ? [{ row, turn, prompt: messages.prompts[0] ?? "" }]
        : [];
    });
  }

  function close() {
    snapshot = undefined;
    dialog.close();
    entries.clear();
    list.replaceChildren();
    error.textContent = "";
  }

  function valid() {
    if (snapshot && host.current() === snapshot.chat) return true;
    if (snapshot) close();
    return false;
  }

  function cancelList() {
    if (!valid() || !snapshot) return;
    const restore = snapshot.restore;
    close();
    restore();
  }

  function choose(button: HTMLButtonElement) {
    if (composing || !valid()) return;
    const target = entries.get(button);
    if (!target) return;
    if (!target.row.hasAttribute("data-bookmarked")) {
      error.textContent = "That bookmark was removed. Choose another entry or close and reopen Bookmarked turns.";
      return;
    }
    // The navigation owner checks exact membership before releasing the modal,
    // revealing Files' chat view, collapsing the editor or moving focus.
    if (!host.goTo(target.row, close)) {
      error.textContent = "That turn is no longer available. Choose another entry or close and reopen Bookmarked turns.";
    }
  }

  function open(chat: Chat) {
    if (host.current() !== chat || document.querySelector("dialog[open], :popover-open")) return;
    const rows = targets(chat);
    snapshot = { chat, restore: captureNavigationOrigin(transcript) };
    error.textContent = "";
    composing = false;
    empty.hidden = rows.length > 0;
    list.hidden = rows.length === 0;
    for (const target of rows) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      const heading = document.createElement("strong");
      const prompt = document.createElement("span");
      button.type = "button";
      button.className = "turn-bookmark-entry";
      heading.textContent = `Turn ${String(target.turn)}`;
      prompt.textContent = target.prompt || "(No message text)";
      button.append(heading, prompt);
      button.onclick = () => {
        choose(button);
      };
      item.append(button);
      list.append(item);
      entries.set(button, target);
    }
    dialog.showModal();
    (entries.keys().next().value ?? cancel).focus({ preventScroll: true });
  }

  cancel.onclick = cancelList;
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    if (!composing) cancelList();
  });
  dialog.addEventListener("compositionstart", () => {
    composing = true;
  });
  dialog.addEventListener("compositionend", () => {
    composing = false;
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== "Escape" && event.key !== " ") return;
    if (!event.repeat) held.delete(event.key);
    if (!dialog.open && !held.has(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    held.add(event.key);
    if (
      event.repeat ||
      event.isComposing ||
      composing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    if (event.key === "Escape" || event.target === cancel) {
      cancelList();
    } else if (event.target instanceof HTMLButtonElement) {
      choose(event.target);
    }
  }, true);
  document.addEventListener("keyup", event => {
    held.delete(event.key);
  }, true);
  return {
    action() {
      const chat = host.current();
      if (chat) {
        return {
          id: chat.id,
          run: () => {
            open(chat);
          },
        };
      }
    },
    sync() {
      if (snapshot) valid();
    },
  };
}
