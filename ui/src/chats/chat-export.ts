// Scope: Chat Markdown copy and file-save actions bound to captured chat identity and archive state.
// Excludes: Transcript Markdown serialization (transcript/conversation-copy.ts) and OS save notice UI (shell/save-text.ts).
import type { Chat, Workspace } from "./chat";
import { conversationMarkdown } from "../transcript/conversation-copy";
import type { textSaveNotice } from "../shell/save-text";
import type { ChatActions } from "./sidebar";

export type ChatExportHost = {
  pending: (id: string) => boolean;
  archived: (id: string) => boolean;
  copyMarkdown: (text: string) => Promise<void>;
  save: ReturnType<typeof textSaveNotice>;
};

export function chatExports(workspace: Workspace, host: ChatExportHost): {
  actions: (get: () => Chat | undefined) => Pick<ChatActions, "canCopy" | "copyMarkdown" | "saveMarkdown">;
  sync: () => void;
} {
  let source: Chat | undefined;
  let wasArchived = false;
  let generation = 0;
  let inFlight = false;
  function valid() {
    return source !== undefined && workspace.chats.includes(source)
      && !host.pending(source.id) && host.archived(source.id) === wasArchived;
  }
  function sync() {
    if (!source || valid()) return;
    generation++;
    source = undefined;
    host.save.clear();
  }
  return {
    sync,
    actions(get) {
      function readable() {
        const chat = get();
        return chat?.hasTurns && workspace.chats.includes(chat) && !host.pending(chat.id) ? chat : undefined;
      }
      return {
        canCopy: () => readable() !== undefined,
        copyMarkdown() {
          const chat = readable();
          if (!chat) return;
          void host.copyMarkdown(conversationMarkdown(chat.button.textContent, chat.body)).catch(() => {
            // Clipboard feedback belongs to the supplied copy operation.
          });
        },
        saveMarkdown() {
          const chat = readable();
          if (!chat || inFlight) return;
          source = chat;
          wasArchived = host.archived(chat.id);
          const attempt = ++generation;
          const text = conversationMarkdown(chat.button.textContent, chat.body);
          inFlight = true;
          const settled = () => { inFlight = false; };
          // Native uncertainty and retry feedback belong to the shared saver.
          void host.save.save({ text, suggestedName: "conversation.md" },
            () => generation === attempt && source === chat && valid()).then(settled, settled);
        },
      };
    },
  };
}
