// Scope: Guarded "Use as new message" / Dismiss policy and #follow-ups review cards for uncertain saved queued messages.
// Excludes: Durable queued-message state (queued-drafts.ts), idle composer reference banners (idle-drafts.ts), and waiting-row DOM (queue-view.ts).
import { copyButton } from "../shell/clipboard";
import type { SavedQueuedText } from "../protocol";
import type { Chat, Workspace } from "../chats/chat";
import { samePlugins } from "./follow-ups";

export type ReferenceActions = {
  canUse: (message: SavedQueuedText) => boolean;
  useProblem: (message: SavedQueuedText) => string;
  use: (message: SavedQueuedText) => void;
  canDismiss: () => boolean;
  dismiss: (message: SavedQueuedText) => void;
};
export type SavedQueueActions = {
  canReview: (thread: string) => boolean;
  dismiss: (thread: string, id: string) => boolean;
  prepareNew: (chat: Chat) => boolean;
  newMessageProblem: (chat: Chat) => string;
};

// The explicit operation owns every guard, including stale handlers and newer
// context. Filling the composer is separate from dispatching a new request.
export function queuedReferenceActions(
  workspace: Workspace,
  host: SavedQueueActions & {
    writable: (chat: Chat) => boolean;
    busy: (chat: Chat) => boolean;
    restore: (chat: Chat, text: string) => void;
  },
): ReferenceActions {
  const useProblem = (value: SavedQueuedText) => {
    const chat = workspace.active;
    if (!chat || !chat.queue.references.includes(value) || !host.canReview(chat.id) || !host.writable(chat) || host.busy(chat)) {
      return "Wait until this chat is connected, idle and editable.";
    }
    if (!samePlugins(chat.plugins, value.message.plugins)) {
      return "Restore this message’s plugin choices or copy its text to keep your current choices.";
    }
    return host.newMessageProblem(chat);
  };
  const canUse = (value: SavedQueuedText) => !useProblem(value);
  return {
    canUse,
    useProblem,
    canDismiss: () => !!workspace.active && host.canReview(workspace.active.id),
    dismiss(value) {
      const chat = workspace.active;
      if (chat && chat.queue.references.includes(value)) host.dismiss(chat.id, value.message.id);
    },
    use(value) {
      const chat = workspace.active;
      if (!chat || !canUse(value) || !host.prepareNew(chat) || !host.dismiss(chat.id, value.message.id)) return;
      host.restore(chat, value.message.text);
    },
  };
}

// Saved references are visible in the queue region. Every activation checks
// the current projection again; detached buttons cannot act on another chat.
export function queuedReferences(host: HTMLElement, actions: ReferenceActions): (rows: readonly SavedQueuedText[]) => void {
  let current: readonly SavedQueuedText[] = [];
  const controls: (() => void)[] = [];
  return rows => {
    if (rows === current) {
      for (const sync of controls) sync();
      return;
    }
    current = rows;
    controls.length = 0;
    host.replaceChildren();
    for (const value of rows) {
      const root = document.createElement("aside");
      root.className = "idle-draft";
      const label = document.createElement("p");
      const text = document.createElement("pre");
      const hint = document.createElement("p");
      const plugins = document.createElement("p");
      plugins.textContent = "Plugins: " + (value.message.plugins === null ? "All"
        : value.message.plugins.length ? value.message.plugins.join(", ") : "None");
      label.textContent = "Saved queued message needs review. It may already have been sent or removed. "
        + "Resume is paused until these references are resolved.";
      text.textContent = value.message.text;
      const use = document.createElement("button");
      const dismiss = document.createElement("button");
      use.type = "button";
      dismiss.type = "button";
      use.textContent = "Use as new message";
      dismiss.textContent = "Dismiss saved queued reference";
      const live = () => root.isConnected && current === rows && rows.includes(value);
      use.onclick = () => { if (live() && actions.canUse(value)) actions.use(value); };
      dismiss.onclick = () => { if (live() && actions.canDismiss()) actions.dismiss(value); };
      const sync = () => {
        use.disabled = !actions.canUse(value);
        dismiss.disabled = !actions.canDismiss();
        hint.textContent = actions.useProblem(value);
        hint.hidden = !hint.textContent;
      };
      controls.push(sync);
      sync();
      root.append(label, text, plugins, copyButton(value.message.text, "Copy saved queued message"), use, dismiss, hint);
      host.append(root);
    }
  };
}
