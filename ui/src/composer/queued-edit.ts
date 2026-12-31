// Scope: "Cancel edit" button, held-Enter suppression, and unchanged-text Undo exit while editing a queued follow-up.
// Excludes: Neighbor-anchored edit state on FollowUps (follow-ups.ts) and composer draft swap/save (composer.ts).
import type { Chat } from "../chats/chat";

// Cancel restores through the composer's existing edit owner. The button never
// holds message contents or decides whether waiting work should run.
export function queuedEdit(
  queue: HTMLButtonElement,
  prompt: HTMLTextAreaElement,
  actions: {
    current: () => Chat | undefined;
    writable: () => boolean;
    finish: (chat: Chat) => void;
  },
): { sync: () => void; undo: () => boolean } {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Cancel edit";
  button.hidden = true;
  queue.before(button);
  let shown: Chat | undefined;
  let handoffEnter = false;

  function finish(chat: Chat | undefined) {
    if (!chat || chat !== actions.current() || !chat.queue.editing || !actions.writable()) return false;
    actions.finish(chat);
    return true;
  }
  function cancel() {
    if (button.hidden || button.disabled || !button.isConnected) return false;
    return finish(shown);
  }
  button.onclick = () => { cancel(); };
  button.onkeydown = event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    handoffEnter = cancel();
  };
  // Cancel returns focus to Message before this physical Enter is released.
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    if (!event.repeat) handoffEnter = false;
    else if (handoffEnter) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener("keyup", event => { if (event.key === "Enter") handoffEnter = false; }, true);
  return {
    sync() {
      const chat = actions.current();
      shown = chat?.queue.editing ? chat : undefined;
      button.hidden = !shown;
      button.disabled = !actions.writable();
    },
    undo() {
      const chat = actions.current();
      return chat?.queue.editingPrompt === prompt.value && finish(chat);
    },
  };
}
