// Scope: Exact-source unsent draft duplication, message-to-draft handoff wiring, duplicate-draft notice, and prompt caret placement.
// Excludes: Transcript "Use text in new chat" button trigger (composer/message-draft.ts) and persistent draft storage (draft-storage.ts).
import { hasMessage, type Chat, type Workspace } from "./chat";
import type { chatList } from "./chat-list";
import { messageDrafts } from "../composer/message-draft";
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

// Both gestures open an unsent draft through the ordinary list and selection
// owners. Only Duplicate carries the current rich input and model choices.
export function draftActions(
  workspace: Workspace,
  transcript: HTMLElement,
  prompt: HTMLTextAreaElement,
  host: {
    list: Pick<ReturnType<typeof chatList>, "add" | "create">;
    select: (chat: Chat) => void;
    defaultModel: () => string;
    available: (chat: Chat) => boolean;
  },
): () => DuplicateDraftAction | undefined {
  const notice = document.createElement("p");
  notice.id = "duplicate-draft-notice";
  notice.className = "window-notice";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  document.body.append(notice);
  let timer: number | undefined;
  function end() {
    prompt.setSelectionRange(prompt.value.length, prompt.value.length);
  }
  messageDrafts(transcript, text => {
    host.select(host.list.create(text, host.defaultModel()));
    end();
  });
  return duplicateDrafts(workspace, {
    available: host.available,
    add: host.list.add,
    select: host.select,
    created() {
      end();
      clearTimeout(timer);
      notice.textContent = "Draft duplicated. Nothing has been sent.";
      notice.hidden = false;
      timer = window.setTimeout(() => { notice.hidden = true; }, 4000);
    },
  });
}
