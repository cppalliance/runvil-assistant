import type { Chat } from "./chat";
import type { ChatSettings, Draft } from "./protocol";

// Ready precedes history. Keep unseen presentation settings through automatic
// saves, and overlay loaded chats without ever retaining their conversation data.
export function chatSettings(chats: () => readonly Chat[]): {
  restore: (entries: readonly ChatSettings[]) => void;
  apply: (draft: Draft) => Draft;
  snapshot: () => ChatSettings[];
  forget: (id: string) => void;
} {
  let saved = new Map<string, ChatSettings>();
  return {
    restore(entries) { saved = new Map(entries.map(({ id, title, pinned }) => [id, { id, title, pinned }])); },
    apply(draft) {
      const entry = saved.get(draft.id);
      return entry ? { ...draft, title: entry.title, pinned: entry.pinned } : draft;
    },
    snapshot() {
      const current = new Map(saved);
      for (const { id, title, pinned, hasTurns } of chats()) {
        // Unsent chats carry their own settings in Drafts.items. Sending a
        // renamed draft transfers only these cosmetic fields to this collection.
        if (hasTurns && (title !== null || pinned)) current.set(id, { id, title, pinned });
        else current.delete(id);
      }
      return [...current.values()];
    },
    forget(id) { saved.delete(id); },
  };
}
