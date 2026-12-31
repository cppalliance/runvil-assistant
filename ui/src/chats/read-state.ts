// Scope: Revision-bound read-state protocol controller, open/render read intents, write timeouts, and batch gesture notices.
// Excludes: DOM visibility observers, button unread classes, and notice banner elements (read-state-view.ts).
import type { Command, ServerEvent, TurnKey } from "../protocol";

type ReadCommand = Extract<Command, { kind: "setReadState" }>;
type ReadEvent = Extract<ServerEvent, { kind: "readStates" | "readStateResult" }>;
type Snapshot = Extract<ServerEvent, { kind: "ready" }>["readStates"];
type Revision = ReadCommand["expected"];
type Attention = "read" | "result" | "reminder";
export type ReadDisplay = {
  readonly attention: Attention | null;
  readonly availability: "loading" | "ready" | "offline" | "unavailable";
  readonly pending: boolean;
  readonly unconfirmed: boolean;
  readonly disabledReason: string | null;
};
export type ReadNotice = {
  readonly kind: "saving" | "saved" | "changed" | "unconfirmed";
  readonly message: string;
};
export type ReadBatch = { readonly count: number; run: () => void };
export type ReadStateHost = {
  transmit: (command: ReadCommand) => boolean;
  caughtUp: () => boolean;
  view: () => { thread: string | null; visible: boolean };
  historyError: () => string | undefined;
  label: (thread: string) => string;
  changed: () => void;
};
export type ReadStates = {
  ready: (snapshot: Snapshot) => void;
  receive: (event: ReadEvent) => void;
  disconnected: () => void;
  sync: () => void;
  select: (thread: string | null, source: "open" | "restore", render: () => void) => void;
  rendered: (key: TurnKey, source: "live" | "history" | "replay") => void;
  mark: (thread: string, operation: "read" | "unread") => void;
  captureRead: (threads: readonly string[]) => ReadBatch;
  state: (thread: string) => ReadDisplay;
  readonly notice: ReadNotice | null;
  dismissNotice: () => void;
};
type Target = { thread: string; revision: Revision };
type Gesture = {
  label: string;
  waiting: number;
  saved: number;
  changed: number;
  unconfirmed: number;
  dismissed: boolean;
  uncertain?: boolean;
  problem?: string;
};
type Write = { request: string; timer: ReturnType<typeof setTimeout>; gesture?: Gesture };
const same = (a: Revision, b: Revision) => a.terminal === b.terminal && a.edit === b.edit;

/** Owns read revisions and feedback. Call sync after visibility/readiness changes;
 * it observes host state and never reconnects. Only mark/batch.run create notices.
 * A waiting open intent is not a pending write. Cancellation cannot undo a send.
 */
export function readStateController(host: ReadStateHost): ReadStates {
  const confirmed = new Map<string, { revision: Revision; attention: Attention }>();
  const available = new Set<string>();
  const writes = new Map<string, Write>();
  const uncertain = new Map<string, number>();
  const rendered = new Map<string, Set<string>>();
  let connected = false;
  let received = false;
  let generation = 0;
  let selecting = false;
  let intent: Target | undefined;
  let latest: Gesture | undefined;

  function state(thread: string): ReadDisplay {
    const availability = !connected
      ? (received ? "offline" : "loading")
      : !available.has(thread) ? "unavailable" : !host.caughtUp() ? "loading" : "ready";
    const pending = writes.has(thread);
    const unconfirmed = uncertain.has(thread);
    const disabledReason = pending ? "Saving this chat’s read state…"
      : unconfirmed ? "Saving was not confirmed. Reconnect before marking this chat again."
      : availability === "offline" ? "Reconnect before marking this chat."
      : availability === "loading" ? "Wait for chats to finish loading."
      : availability === "unavailable" ? "This chat’s current read state is unavailable." : null;
    return { attention: confirmed.get(thread)?.attention ?? null, availability, pending, unconfirmed, disabledReason };
  }

  function notice(): ReadNotice | null {
    if (!latest || latest.dismissed) return null;
    const { label, waiting, saved, changed, unconfirmed } = latest;
    if (waiting) return { kind: "saving", message: `${label}: saving (${String(waiting)} pending).` };
    const kind = unconfirmed ? "unconfirmed" : changed ? "changed" : "saved";
    const summary = `${String(saved)} saved, ${String(changed)} changed or skipped, ${String(unconfirmed)} not confirmed.`;
    let guidance = "";
    if (unconfirmed) {
      guidance = latest.uncertain
        ? " Reconnect to check current state; this does not confirm which request saved."
        : " " + (latest.problem ?? "Saving was not confirmed. Check current state and choose a fresh action.");
    } else if (changed) {
      guidance = " Review current state and choose a fresh action.";
    }
    return { kind, message: `${label}: ${summary}${guidance}` };
  }

  function gesture(label: string): Gesture {
    latest = { label, waiting: 0, saved: 0, changed: 0, unconfirmed: 0, dismissed: false };
    return latest;
  }

  function finish(thread: string, write: Write, outcome: "saved" | "changed" | "unconfirmed") {
    if (writes.get(thread) !== write) return;
    clearTimeout(write.timer);
    writes.delete(thread);
    if (write.gesture) {
      write.gesture.waiting--;
      write.gesture[outcome]++;
    }
  }

  function expire(thread: string, write: Write) {
    if (writes.get(thread) !== write) return;
    uncertain.set(thread, generation);
    if (write.gesture) write.gesture.uncertain = true;
    finish(thread, write, "unconfirmed");
    host.changed();
  }

  function submit(target: Target, operation: "read" | "unread", action?: Gesture) {
    const current = confirmed.get(target.thread);
    if (state(target.thread).disabledReason || !current || !same(current.revision, target.revision)) {
      if (action) action.changed++;
      return;
    }
    const request = crypto.randomUUID();
    if (!host.transmit({ kind: "setReadState", request, thread: target.thread, expected: target.revision, operation })) {
      if (action) {
        action.unconfirmed++;
        action.problem = "The command was not sent. Check the connection and choose a fresh action.";
      }
      return;
    }
    const write: Write = { request, gesture: action, timer: setTimeout(() => { expire(target.thread, write); }, 15_000) };
    writes.set(target.thread, write);
    if (action) action.waiting++;
  }

  function snapshot(value: Snapshot) {
    available.clear();
    for (const valueState of value.states) {
      if (valueState.kind !== "available") continue;
      const { thread } = valueState;
      confirmed.set(thread, { revision: { ...valueState.revision }, attention: valueState.attention });
      available.add(thread);
    }
  }

  function sync() {
    if (selecting) return;
    // A new Ready plus caught-up state reconciles current truth, not the cause
    // of a lost request. It never changes that request's notice to Saved.
    if (connected && host.caughtUp()) {
      for (const [thread, previous] of uncertain) {
        if (generation > previous && available.has(thread)) uncertain.delete(thread);
      }
    }
    if (!intent) return;
    const view = host.view();
    const current = confirmed.get(intent.thread);
    if (!connected || host.historyError() || !view.visible || view.thread !== intent.thread
      || !available.has(intent.thread) || !current || !same(current.revision, intent.revision)) {
      intent = undefined;
      return;
    }
    if (!host.caughtUp() || (intent.revision.terminal !== null && !rendered.get(intent.thread)?.has(intent.revision.terminal))) {
      return;
    }
    const target = intent;
    intent = undefined;
    submit(target, "read");
  }

  function capture(thread: string): Target | undefined {
    const current = confirmed.get(thread);
    return connected && available.has(thread) && current ? { thread, revision: { ...current.revision } } : undefined;
  }

  return {
    state,
    get notice() { return notice(); },
    dismissNotice() {
      if (latest) latest.dismissed = true;
      host.changed();
    },
    ready(value) {
      connected = received = true;
      generation++;
      snapshot(value);
      sync();
      host.changed();
    },
    receive(event) {
      if (event.kind === "readStates") {
        snapshot(event.snapshot);
        sync();
        host.changed();
        return;
      }
      const write = writes.get(event.thread);
      if (!write || write.request !== event.request) return;
      if (event.result.kind === "unavailable" && write.gesture) {
        write.gesture.problem = {
          busy: "This change was not saved because another change is saving. Wait, then choose a fresh action.",
          storage: "This change was not saved. Check storage availability, then choose a fresh action.",
          history: "This change was not saved because chat history is unavailable. Reconnect to load it again.",
          missing: "This change was not saved because the chat is unavailable.",
        }[event.result.reason];
      }
      finish(event.thread, write, event.result.kind === "unavailable" ? "unconfirmed" : event.result.kind);
      host.changed();
    },
    disconnected() {
      connected = false;
      intent = undefined;
      for (const [thread, write] of writes) {
        uncertain.set(thread, generation);
        if (write.gesture) write.gesture.uncertain = true;
        finish(thread, write, "unconfirmed");
      }
      host.changed();
    },
    sync,
    select(thread, source, render) {
      intent = source === "open" && thread && confirmed.get(thread)?.attention !== "read" ? capture(thread) : undefined;
      selecting = true;
      try {
        render();
      } catch (error) {
        intent = undefined;
        throw error;
      } finally {
        selecting = false;
      }
      sync();
      host.changed();
    },
    rendered(key, source) {
      const terminals = rendered.get(key.thread) ?? new Set<string>();
      const fresh = !terminals.has(key.id);
      terminals.add(key.id);
      rendered.set(key.thread, terminals);
      const view = host.view();
      const current = confirmed.get(key.thread);
      if (fresh && source === "live" && host.caughtUp() && view.visible && view.thread === key.thread
        && current?.attention === "result" && current.revision.terminal === key.id) {
        intent = capture(key.thread);
      }
      sync();
      host.changed();
    },
    mark(thread, operation) {
      if (intent?.thread === thread) intent = undefined;
      const action = gesture(`${host.label(thread)} · Mark as ${operation}`);
      const target = capture(thread);
      if (target) submit(target, operation, action);
      else action.unconfirmed++;
      host.changed();
    },
    captureRead(threads) {
      const targets = [...new Set(threads)].flatMap(thread => {
        const target = capture(thread);
        return target && confirmed.get(thread)?.attention !== "read" ? [target] : [];
      });
      let used = false;
      return {
        count: targets.length,
        run() {
          if (used) return;
          used = true;
          const action = gesture("Mark all as read");
          for (const target of targets) {
            if (intent?.thread === target.thread) intent = undefined;
            submit(target, "read", action);
          }
          host.changed();
        },
      };
    },
  };
}
