// Scope: Durable idle-chat draft capture, submission identity tracking, admission confirmation, and uncertain-submission reference notices.
// Excludes: Queued follow-up draft persistence (queued-drafts.ts), Ready coordinator ordering (conversation-recovery.ts), and Remember storage writes (chats/draft-storage.ts).
import { hasMessage, type Chat, type Workspace } from "../chats/chat";
import { copyButton } from "../shell/clipboard";
import { fitsPrompt } from "./follow-ups";
import {
  MAX_IDLE_DRAFTS,
  type Drafts,
  type IdleDraft,
  type SubmissionRecovery,
  type SubmissionState,
  type TurnEvent,
  type TurnKey,
} from "../protocol";

// These keyed durable events are emitted only by an admitted thread, after its
// Input record. Failed also represents pre-admission rejection; provisional
// text/progress and socket-send success are never admission evidence.
export function confirmsSubmittedInput(event: TurnEvent): boolean {
  switch (event.kind) {
    case "permission":
    case "permissionResolved":
    case "approvalsForTurn":
    case "toolStarted":
    case "started":
    case "output":
    case "blocked":
    case "steered":
    case "update":
    case "answer":
    case "interruptedAnswer":
    case "stopped":
      return true;
    case "failed":
    case "preview":
    case "toolProgress":
      return false;
  }
}

type Saved = {
  draft: IdleDraft;
  state: SubmissionState | "local" | "sending";
  notice?: { root: HTMLElement; message: HTMLElement; use: HTMLButtonElement; dismiss: HTMLButtonElement };
  seenText?: string;
};
type Host = {
  pending: (thread: string) => boolean;
  writable: (chat: Chat) => boolean;
  // Refuse any nonempty or blocked composer; true means only text was restored.
  restore: (chat: Chat, text: string, focus?: boolean) => boolean;
  changed: () => void;
};

// One owner retains unseen text through history hydration and keeps uncertain
// submissions separate from the editable composer. The store remains a plain
// snapshot; no restoration path dispatches model work.
export function idleDrafts(workspace: Workspace, host: Host): {
  ready: (drafts: Drafts | null, recovery: readonly SubmissionRecovery[]) => void;
  // Exact public Input or a durable keyed event proving that Input was committed.
  observed: (key: TurnKey) => void;
  submission: (chat: Chat) => string;
  // Explicit new use only: refuse retained idle text and preserve it on failure.
  prepareNew: (chat: Chat) => boolean;
  newMessageProblem: (chat: Chat) => string;
  sent: (key: TurnKey) => void;
  snapshot: () => IdleDraft[];
  warning: () => string;
  sync: () => void;
  forget: (thread: string) => void;
} {
  const saved = new Map<string, Saved>();
  // Keep identity through clear/retype and attachment selection even when text
  // is omitted from persistence. A stale saved copy must match the later Send.
  const nextSubmission = new Map<string, string>();
  const historical = new Set<string>();
  let restored = false;
  let dirty = false;

  function plain(chat: Chat) {
    return chat.hasTurns && historical.has(chat.id) && !host.pending(chat.id)
      && !chat.selection && !chat.quotes.length && !chat.mcp && !chat.instructions
      && !chat.queue.editing && !chat.queue.messages.length && !chat.queue.steering;
  }

  function uncertain(entry: Saved) {
    return entry.state === "used" || entry.state === "unavailable" || entry.state === "sending";
  }

  function discardSaved(thread: string) {
    const entry = saved.get(thread);
    if (!entry) return;
    entry.notice?.root.remove();
    saved.delete(thread);
    dirty = true;
  }

  function submissionId(thread: string) {
    const current = nextSubmission.get(thread) ?? crypto.randomUUID();
    nextSubmission.set(thread, current);
    return current;
  }

  function changed() {
    dirty = false;
    host.changed();
  }

  function newMessageProblem(chat: Chat) {
    if (!workspace.online || !host.writable(chat) || host.pending(chat.id)) {
      return "Wait until this chat is connected, idle and editable.";
    }
    if (
      chat.text || chat.selection || chat.quotes.length || chat.mcp || chat.instructions
      || chat.queue.editing || chat.queue.steering
    ) {
      return "Keep or clear the current composer contents before using a saved message.";
    }
    if (saved.has(chat.id)) return "Review or dismiss the saved composer message before using this queued reference.";
    return "";
  }

  function makeLocal(entry: Saved) {
    entry.state = "local";
    nextSubmission.set(entry.draft.thread, entry.draft.submission);
    dirty = true;
    entry.notice?.root.remove();
    delete entry.notice;
  }

  function capture() {
    for (const chat of workspace.chats) {
      const entry = saved.get(chat.id);
      if (!host.writable(chat)) continue;
      if (!historical.has(chat.id)) continue;
      // A reference must remain durable even while its user types newer text.
      if (entry && uncertain(entry)) continue;
      if (entry?.state === "unused") continue; // Wait for recovery to settle.
      if (!plain(chat) || !hasMessage(chat.text) || !fitsPrompt(chat.text)) {
        if (entry?.state === "local" && !host.pending(chat.id)) discardSaved(chat.id);
        continue;
      }
      if (entry?.draft.text === chat.text) continue;
      if (entry) entry.draft.text = chat.text;
      else {
        saved.set(chat.id, {
          draft: { thread: chat.id, submission: submissionId(chat.id), text: chat.text },
          state: "local",
        });
      }
      dirty = true;
    }
  }

  function showReference(chat: Chat, entry: Saved) {
    if (!entry.notice) {
      const root = document.createElement("aside");
      root.className = "idle-draft";
      const message = document.createElement("p");
      message.setAttribute("role", "status");
      const text = document.createElement("pre");
      text.textContent = entry.draft.text;
      const use = document.createElement("button");
      const dismiss = document.createElement("button");
      use.type = "button";
      dismiss.type = "button";
      use.textContent = "Use as new message";
      dismiss.textContent = "Dismiss saved reference";
      use.onclick = () => {
        if (saved.get(chat.id) !== entry || !workspace.online || !host.writable(chat) || !plain(chat)
          || chat.text !== "" || !host.restore(chat, entry.draft.text, true)) return;
        discardSaved(chat.id);
        nextSubmission.delete(chat.id);
        saved.set(chat.id, {
          draft: { thread: chat.id, submission: submissionId(chat.id), text: chat.text },
          state: "local",
        });
        changed();
      };
      dismiss.onclick = () => {
        if (saved.get(chat.id) !== entry || !workspace.online || !host.writable(chat) || host.pending(chat.id)) return;
        discardSaved(chat.id);
        changed();
      };
      root.append(message, text, copyButton(entry.draft.text, "Copy saved message"), use, dismiss);
      chat.body.append(root);
      entry.notice = { root, message, use, dismiss };
    }
    entry.notice.message.textContent = (entry.state === "unavailable"
      ? "Could not verify this saved message. It may already have been sent."
      : "Message may already have been sent. Saved for reference.")
      + (hasMessage(chat.text) ? " Composer text is not saved while this reference remains." : "");
    entry.notice.use.disabled = !workspace.online || !host.writable(chat) || !plain(chat) || chat.text !== "";
    entry.notice.dismiss.disabled = !workspace.online || !host.writable(chat) || host.pending(chat.id);
  }

  return {
    ready(drafts, recovery) {
      if (!restored && drafts) {
        for (const draft of drafts.idleDrafts) {
          if (!saved.has(draft.thread)) saved.set(draft.thread, { draft: { ...draft }, state: "unavailable" });
        }
        restored = true;
      }
      for (const observation of recovery) {
        const entry = saved.get(observation.thread);
        if (entry?.draft.submission !== observation.submission) continue;
        // Restoring text can be blocked by newer attachments or an edit lease.
        // The next direct Send still must consume this old on-disk identity.
        if (observation.state === "unused") nextSubmission.set(observation.thread, observation.submission);
        if (entry.state === "local" && observation.state === "unused") continue;
        if (observation.state !== "unused" && nextSubmission.get(observation.thread) === observation.submission) {
          nextSubmission.delete(observation.thread);
        }
        entry.state = observation.state;
      }
    },
    observed(key) {
      historical.add(key.thread);
      if (nextSubmission.get(key.thread) === key.id) nextSubmission.delete(key.thread);
      if (saved.get(key.thread)?.draft.submission === key.id) discardSaved(key.thread);
    },
    submission(chat) {
      capture();
      return submissionId(chat.id);
    },
    prepareNew(chat) {
      if (newMessageProblem(chat)) return false;
      nextSubmission.set(chat.id, crypto.randomUUID());
      return true;
    },
    newMessageProblem,
    sent(key) {
      const entry = saved.get(key.thread);
      if (nextSubmission.get(key.thread) === key.id) nextSubmission.delete(key.thread);
      if (entry?.draft.submission === key.id) entry.state = "sending";
    },
    snapshot() {
      capture();
      return [...saved.values()].map(({ draft }) => ({ ...draft }));
    },
    warning() {
      return saved.size > MAX_IDLE_DRAFTS
        ? `Only ${String(MAX_IDLE_DRAFTS)} idle messages can be saved. Clear or send a saved message, then retry saving.` : "";
    },
    sync() {
      for (const [thread, entry] of saved) {
        const chat = workspace.chats.find(item => item.id === thread);
        if (!chat) continue;
        if (entry.state === "unused" && host.writable(chat) && entry.seenText !== undefined && entry.seenText !== chat.text) {
          makeLocal(entry);
        }
        entry.seenText = chat.text;
        if (entry.state === "unused" && workspace.online && host.writable(chat) && plain(chat)) {
          // Newer input wins. The unused identity still belongs to this draft.
          if (chat.text !== "" || host.restore(chat, entry.draft.text)) {
            makeLocal(entry);
          }
        } else if (uncertain(entry) && !host.pending(thread)) showReference(chat, entry);
      }
      capture();
      if (workspace.online && dirty) changed();
    },
    forget(thread) {
      discardSaved(thread);
      nextSubmission.delete(thread);
      historical.delete(thread);
    },
  };
}
