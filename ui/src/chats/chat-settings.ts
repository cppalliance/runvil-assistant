// Scope: Per-chat presentation settings map preserving unseen or archived titles, pins, and chat instructions across saves.
// Excludes: Workspace draft storage (draft-storage.ts) and chat instruction editor UI (composer/chat-instructions.ts).
import type { Chat } from "./chat";
import type { ChatSettings, Draft } from "../protocol";

// Ready precedes history. Keep unseen chat preferences through automatic
// saves, and overlay loaded chats without ever retaining their conversation data.
export function chatSettings(chats: () => readonly Chat[]): {
  restore: (entries: readonly ChatSettings[]) => void;
  apply: (draft: Draft) => Draft;
  snapshot: () => ChatSettings[];
  forget: (id: string) => void;
} {
  let saved = new Map<string, ChatSettings>();
  return {
    restore(entries) {
      saved = new Map(entries.map(({ id, title, pinned, chatInstructions }) =>
        [id, { id, title, pinned, chatInstructions: chatInstructions ?? null }]));
    },
    apply(draft) {
      const entry = saved.get(draft.id);
      return entry
        ? { ...draft, title: entry.title, pinned: entry.pinned, chatInstructions: entry.chatInstructions }
        : draft;
    },
    snapshot() {
      const current = new Map(saved);
      for (const { id, title, pinned, hasTurns, chatInstructions } of chats()) {
        // Unsent chats carry their own settings in Drafts.items. Sending a
        // started draft transfers its preferences to this collection. Historical
        // turn captures never supply or replace the current preference.
        if (hasTurns && (title !== null || pinned || chatInstructions)) {
          current.set(id, { id, title, pinned, chatInstructions: chatInstructions ?? null });
        }
        else current.delete(id);
      }
      return [...current.values()];
    },
    forget(id) { saved.delete(id); },
  };
}
