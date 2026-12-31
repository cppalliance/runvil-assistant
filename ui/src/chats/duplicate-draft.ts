// Scope: Exact-source unsent draft duplication eligibility, rich-input cloning, and one-shot menu action identity.
// Excludes: Duplicate-draft notice and caret wiring (draft-actions.ts) and persistent draft storage (draft-storage.ts).
import { hasMessage, type Chat, type Workspace } from "./chat";
import type { Draft } from "../protocol";

export type DuplicateDraftAction = { id: string; run: () => void };

// Offer one exact unsent source. Rechecking a menu must not retarget its action;
// edits within that source are captured only when the user activates it.
export function duplicateDrafts(workspace: Workspace, host: {
  available: (chat: Chat) => boolean;
  add: (draft: Draft) => Chat;
  select: (chat: Chat) => void;
  created: () => void;
}): () => DuplicateDraftAction | undefined {
  let offered: { source: Chat; action: DuplicateDraftAction; used: boolean } | undefined;

  function eligible(chat: Chat | undefined): chat is Chat {
    return !!chat && workspace.online && workspace.active === chat && workspace.chats.includes(chat)
      && !chat.hasTurns && host.available(chat)
      && (!chat.selection || chat.selection.kind === "ready")
      && !chat.queue.editing && !chat.queue.messages.length && !chat.queue.references.length
      && !chat.queue.steering && !chat.queue.paused
      && (hasMessage(chat.text) || !!chat.selection?.files.length || !!chat.quotes.length);
  }

  return () => {
    const source = workspace.active;
    if (!eligible(source)) {
      offered = undefined;
      return;
    }
    if (offered?.source === source && !offered.used) return offered.action;
    const offer = { source, used: false, action: { id: crypto.randomUUID(), run } };
    offered = offer;
    function run() {
      if (offer.used) return;
      offer.used = true;
      if (offered !== offer || !eligible(source)) return;
      const { text, model, effort, maxTokens, maxToolCalls, chatInstructions, project, plugins } = source;
      const draft: Draft = {
        id: crypto.randomUUID(),
        text,
        model,
        effort,
        maxTokens,
        maxToolCalls,
        chatInstructions: chatInstructions ?? null,
        project,
        plugins: plugins ? [...plugins] : null,
        title: null,
        pinned: false,
      };
      const selection = source.selection ? {
        kind: "ready" as const,
        files: source.selection.files.map(file => ({ ...file, payload: { ...file.payload } })),
      } : undefined;
      const quotes = [...source.quotes];
      const instructions = source.instructions ? { ...source.instructions } : undefined;
      const mcp = source.mcp;
      const copy = host.add(draft);
      copy.selection = selection;
      copy.quotes = quotes;
      copy.instructions = instructions;
      copy.mcp = mcp;
      host.select(copy);
      host.created();
    }
    return offer.action;
  };
}
