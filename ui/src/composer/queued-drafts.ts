// Scope: Durable queued-message persistence, Ready recovery reconciliation, capacity checks, and uncertain-submission reference retention.
// Excludes: Live in-memory FollowUps queue (follow-ups.ts), reference review DOM (queued-references.ts), and Ready coordinator ordering (conversation-recovery.ts).
import type { Chat, Workspace } from "../chats/chat";
import { samePlugins, type QueuedMessage } from "./follow-ups";
import { MAX_SAVED_QUEUED_MESSAGES, MAX_SAVED_QUEUES } from "../protocol";
import type {
  QueuedText,
  SavedQueue,
  SavedQueuedText,
  SubmissionRecovery,
  SubmissionState,
  TurnKey,
} from "../protocol";

type Entry = { value: SavedQueuedText; state: SubmissionState | "local" | "sending"; linked: boolean };
type Bucket = { rows: Entry[]; hydrated: boolean };
type Host = {
  settled: (thread: string) => boolean;
  writable: (thread: string) => boolean;
  changed: () => void;
};
type Snapshot = { kind: "saveable"; queues: SavedQueue[] } | { kind: "unsaved"; message: string };

export type QueuedDrafts = {
  ready: (queues: SavedQueue[], recovery: SubmissionRecovery[]) => void;
  recovered: (thread: string) => void;
  observedInput: (key: TurnKey) => void;
  observedSteered: (thread: string, request: string, text: string) => void;
  submitted: (thread: string, message: QueuedMessage) => void;
  sync: () => void;
  canResume: (thread: string) => boolean;
  canReview: (thread: string) => boolean;
  references: (thread: string) => SavedQueuedText[];
  dismiss: (thread: string, id: string) => boolean;
  snapshot: () => Snapshot;
  forget: (thread: string) => void;
};

const copy = (message: QueuedText): QueuedText => ({
  ...message,
  plugins: message.plugins ? [...message.plugins] : null,
});
const plain = (message: QueuedMessage) => !message.files.length && !message.quotes.length;
const reference = (entry: Entry) =>
  entry.value.reference || entry.state === "used" || entry.state === "unavailable";

// This owner retains references independently of FollowUps' eight waiting rows.
// Ready receipts alone never make saved work resumable or confirm consumption.
export function queuedDrafts(workspace: Workspace, host: Host): QueuedDrafts {
  const saved = new Map<string, Bucket>();
  const consumed = new Map<string, Set<string>>();
  let restored = false;
  let dirty = false;
  const chatFor = (thread: string) => workspace.chats.find(chat => chat.id === thread);
  const editable = (thread: string) => workspace.online && host.writable(thread) && host.settled(thread);

  function bucket(thread: string): Bucket {
    let current = saved.get(thread);
    if (!current) {
      current = { rows: [], hydrated: true };
      saved.set(thread, current);
    }
    return current;
  }
  function remove(thread: string, id: string) {
    const current = saved.get(thread);
    if (!current) return;
    const before = current.rows.length;
    current.rows = current.rows.filter(entry => entry.value.message.id !== id);
    dirty ||= current.rows.length !== before;
  }
  function observed(thread: string, id: string) {
    if (!saved.get(thread)?.rows.some(entry => entry.value.message.id === id)
      && !chatFor(thread)?.queue.messages.some(message => message.id === id)) return;
    let ids = consumed.get(thread);
    if (!ids) {
      ids = new Set();
      consumed.set(thread, ids);
    }
    ids.add(id);
    remove(thread, id);
  }
  function capture(chat: Chat) {
    const current = bucket(chat.id);
    // FollowUps retains the committed original behind an unfinished editor.
    // Its snapshot also excludes a complete rich message, never just its files.
    const messages = chat.queue.snapshot(chat.text).queue;
    const ids = new Set(messages.map(message => message.id));
    current.rows = current.rows.filter(entry => {
      if (!entry.linked || reference(entry) || ids.has(entry.value.message.id)) return true;
      dirty = true;
      return false;
    });
    for (const message of messages) {
      if (consumed.get(chat.id)?.has(message.id)) continue;
      const entry = current.rows.find(item => item.value.message.id === message.id);
      if (entry) {
        if (reference(entry)) continue;
        if (entry.value.message.text !== message.text || !samePlugins(entry.value.message.plugins, message.plugins)) {
          // A changed instruction must get a new identity from FollowUps.
          entry.value.reference = true;
          dirty = true;
          continue;
        }
        entry.linked = true;
        entry.state = "local";
      } else {
        current.rows.push({ value: { message: copy(message), reference: false }, state: "local", linked: true });
        dirty = true;
      }
    }
    // Keep the actual waiting order; unresolved references retain their identity.
    const waiting = current.rows.filter(entry => !reference(entry));
    const order = new Map(messages.map((message, index) => [message.id, index]));
    waiting.sort((a, b) => (order.get(a.value.message.id) ?? Infinity) - (order.get(b.value.message.id) ?? Infinity));
    let index = 0;
    const next = current.rows.map(entry => {
      if (reference(entry)) return entry;
      const replacement = waiting[index++];
      if (!replacement) throw new Error("Missing waiting queue row");
      return replacement;
    });
    if (next.some((entry, position) => entry !== current.rows[position])) {
      current.rows = next;
      dirty = true;
    }
  }
  function notify() {
    if (!dirty || !workspace.online) return;
    dirty = false;
    host.changed();
  }
  return {
    ready(queues: SavedQueue[], recovery: SubmissionRecovery[]) {
      if (!restored) {
        for (const queue of queues) {
          saved.set(queue.thread, {
            hydrated: false,
            rows: queue.rows.map(value => ({
              value: { message: copy(value.message), reference: value.reference },
              state: "unavailable",
              linked: false,
            })),
          });
        }
        restored = true;
      }
      for (const receipt of recovery) {
        const current = saved.get(receipt.thread);
        const entry = current?.rows.find(item => item.value.message.id === receipt.submission);
        if (!entry || (entry.state === "local" && receipt.state === "unused")) continue;
        if (current && entry.state === "unavailable" && receipt.state === "unused" && !entry.linked) {
          current.hydrated = false;
        }
        if (receipt.state !== "unused" && !entry.value.reference) {
          entry.value.reference = true;
          dirty = true;
        }
        entry.state = receipt.state;
      }
    },
    // Called after Rust's live FollowUp snapshot has been applied. A durable-only
    // row may have been deleted in that newer snapshot: keep it as a reference.
    recovered(thread: string) {
      const current = saved.get(thread);
      const chat = chatFor(thread);
      if (!current || !chat) return;
      const ids = new Set(chat.queue.snapshot(chat.text).queue.map(message => message.id));
      for (const entry of current.rows) {
        if (!ids.has(entry.value.message.id) && !entry.value.reference) {
          entry.value.reference = true;
          dirty = true;
        }
      }
      current.hydrated = true;
      capture(chat);
    },
    observedInput({ thread, id }: TurnKey) { observed(thread, id); },
    observedSteered(thread: string, request: string, text: string) {
      const entry = saved.get(thread)?.rows.find(item => item.value.message.id === request);
      if (entry && entry.value.message.text === text) observed(thread, request);
    },
    submitted(thread: string, message: QueuedMessage) {
      if (!plain(message)) return;
      const current = bucket(thread);
      let entry = current.rows.find(item => item.value.message.id === message.id);
      if (!entry) {
        entry = {
          value: {
            message: {
              id: message.id,
              text: message.prompt,
              plugins: message.plugins ? [...message.plugins] : null,
            },
            reference: true,
          },
          state: "sending",
          linked: false,
        };
        current.rows.push(entry);
      }
      entry.value.reference = true;
      entry.state = "sending";
      entry.linked = false;
      dirty = true;
    },
    sync() {
      if (!restored) return;
      for (const chat of workspace.chats) {
        const references = saved.get(chat.id)?.rows.filter(reference).map(entry => ({
          message: copy(entry.value.message),
          reference: entry.value.reference,
        })) ?? [];
        if (JSON.stringify(chat.queue.references) !== JSON.stringify(references)) {
          chat.queue.showReferences(references);
        }
        if (!workspace.online || !host.writable(chat.id)) continue;
        const current = bucket(chat.id);
        if (!current.hydrated && editable(chat.id) && !chat.queue.editing) {
          const existing = new Set(chat.queue.messages.map(message => message.id));
          const waiting = current.rows.filter(
            entry => !reference(entry) && !consumed.get(chat.id)?.has(entry.value.message.id),
          );
          if (!existing.size && waiting.length <= 8) {
            chat.queue.restore(waiting.map(entry => copy(entry.value.message)), null);
          } else {
            for (const entry of waiting) {
              if (!existing.has(entry.value.message.id)) {
                entry.value.reference = true;
                dirty = true;
              }
            }
          }
          current.hydrated = true;
        }
        capture(chat);
        const next = current.rows.filter(reference).map(entry => ({
          message: copy(entry.value.message),
          reference: entry.value.reference,
        }));
        if (JSON.stringify(chat.queue.references) !== JSON.stringify(next)) {
          chat.queue.showReferences(next);
        }
      }
      notify();
    },
    canResume(thread: string) {
      const current = saved.get(thread);
      return editable(thread) && (!current || (current.hydrated && !current.rows.some(reference)));
    },
    canReview: editable,
    references(thread: string): SavedQueuedText[] {
      return saved.get(thread)?.rows.filter(reference).map(entry => ({
        message: copy(entry.value.message),
        reference: entry.value.reference,
      })) ?? [];
    },
    dismiss(thread: string, id: string): boolean {
      if (!editable(thread)) return false;
      const entry = saved.get(thread)?.rows.find(item => item.value.message.id === id);
      if (!entry || !reference(entry)) return false;
      const chat = chatFor(thread);
      const message = chat?.queue.messages.find(item => item.id === id);
      if (message && chat) chat.queue.remove(message);
      observed(thread, id);
      notify();
      return true;
    },
    snapshot(): Snapshot {
      if (restored && workspace.online) {
        for (const chat of workspace.chats) {
          if (host.writable(chat.id)) capture(chat);
        }
      }
      const queues = [...saved]
        .filter(([, current]) => current.rows.length > 0)
        .map(([thread, current]) => ({
          thread,
          rows: current.rows.map(entry => ({
            message: copy(entry.value.message),
            reference: entry.value.reference,
          })),
        }));
      if (queues.length > MAX_SAVED_QUEUES || queues.some(queue => queue.rows.length > MAX_SAVED_QUEUED_MESSAGES)) {
        return {
          kind: "unsaved",
          message: `Drafts, queued messages and chat settings are not saved. Keep at most ${String(MAX_SAVED_QUEUED_MESSAGES)} saved messages per chat and ${String(MAX_SAVED_QUEUES)} saved chats, then retry saving. Copy or dismiss a saved reference first.`,
        };
      }
      return { kind: "saveable", queues };
    },
    forget(thread: string) {
      if (saved.delete(thread)) dirty = true;
      consumed.delete(thread);
    },
  };
}
