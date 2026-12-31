import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { connect } = await loadSource("transport/connection.ts");
const { message: socketMessage } = await loadSource("transport/socket-events.ts");
const key = { thread: "chat", id: "turn" };
const resume = { id: key.id, through: 1, approval: null, approvalsForTurn: false, steering: null };
const ready = {
  readStates: { states: [] },
  active: [], archivedThreads: [], idleDraftRecovery: [], queuedDraftRecovery: [],
  kind: "ready", approvalsDisabled: false, projects: [], unsaved: false,
  providers: [], plugins: [], models: {}, drafts: null,
};

test("saved queue receipts remain distinct from reference flags and reject invalid identity or state", () => {
  const thread = crypto.randomUUID(), submission = crypto.randomUUID();
  const record = { message: { id: submission, text: "Saved", plugins: null }, reference: true };
  const drafts = { items: [], selected: null, chatSettings: [], idleDrafts: [], queuedDrafts: [{ thread, rows: [record] }],
    appearance: { theme: "dark", sendKey: "enter", taskbarAttention: "all", hidePinned: false, hideProjects: false, pinnedProjects: [] } };
  for (const state of ["unused", "used", "unavailable"]) {
    const decoded = socketMessage.parse({ ...ready, drafts, queuedDraftRecovery: [{ thread, submission, state }] });
    assert.deepEqual(decoded.drafts.queuedDrafts, drafts.queuedDrafts);
  }
  assert.equal(socketMessage.safeParse({ ...ready, drafts, queuedDraftRecovery: [{ thread, submission, state: "completed" }] }).success, false);
  assert.equal(socketMessage.safeParse({ ...ready, drafts: { ...drafts, queuedDrafts: [{ thread, rows: [{ ...record, message: { ...record.message, id: "not-an-identity" } }] }] } }).success, false);
  assert.equal(socketMessage.safeParse({ ...ready, drafts: { ...drafts, queuedDrafts: [{ thread, rows: Array(17).fill(record) }] } }).success, false);
});

function session(t, jitter = [], history = false) {
  const timers = new Map();
  const sent = [], statuses = [], events = [];
  let now = 0, sequence = 0, socket;
  let recover = [];
  t.mock.method(Math, "random", () => jitter.shift() ?? 0.5);
  globalThis.window = {
    assistantToken: "test", location: { href: "http://localhost/" },
    performance: { now: () => now },
    setTimeout(run, ms) {
      timers.set(++sequence, { run, ms, at: now + ms });
      return sequence;
    },
    clearTimeout(id) { timers.delete(id); },
    WebSocket: class {
      static OPEN = 1;
      readyState = 1;
      constructor() { socket = this; }
      send(text) { sent.push(JSON.parse(text)); }
      close() { this.readyState = 3; this.onclose?.(); }
    },
  };
  t.after(() => { delete globalThis.window; });
  const client = connect(event => events.push(event), state => statuses.push(state),
    () => ({ ...(history ? { history: true } : {}), recover: recover.map(key => ({ key, seen: 1, restore: false })) }));
  const receive = event => socket.onmessage({ data: JSON.stringify(["preview", "stopped"].includes(event.kind) ? { kind: "turn", key: { ...key, id: event.id }, event } : event) });
  return {
    ...client, sent, events, statuses, timers, receive,
    get socket() { return socket; },
    close() { socket.close(); },
    resumeTurn() { recover = [key]; },
    resumeTurns(keys) { recover = keys; },
    authenticate(completeHistory = true, active = []) {
      socket.onopen();
      receive({ ...ready, active });
      if (history && completeHistory) receive({ kind: "historyComplete" });
      for (const key of recover) receive({ kind: "resumed", key, resume: { ...resume, id: key.id }, restore: null });
      assert.equal(timers.size, history && !completeHistory ? 1 : 0);
    },
    idle(ms) { now += ms; },
    advance(ms) {
      const end = now + ms;
      while (true) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        const [id, task] = next;
        now = task.at;
        timers.delete(id);
        task.run();
      }
      now = end;
    },
    runTimer(ms) {
      assert.equal(timers.size, 1);
      const [id, task] = timers.entries().next().value;
      assert.equal(Math.round(task.ms), ms);
      timers.delete(id);
      now += task.ms;
      task.run();
    },
  };
}

test("archive confirmations stay correlated and reconnect never repeats the mutation", t => {
  const c = session(t);
  c.authenticate();
  const command = { kind: "setArchive", thread: crypto.randomUUID(), archived: true };
  assert.ok(c.transmit(command));
  c.close();
  c.runTimer(600);
  c.authenticate();
  assert.deepEqual(c.sent.filter(frame => frame.kind), [command]);
  const event = { kind: "archiveResult", thread: command.thread, archived: true, error: null };
  c.receive(event);
  assert.deepEqual(c.events.at(-1), event);
});

test("explicit online reconnect retires captured callbacks and sends only a fresh recovery Hello", t => {
  const c = session(t);
  const old = c.socket;
  const callbacks = { message: old.onmessage, close: old.onclose, open: old.onopen,
    timeout: [...c.timers.values()][0].run };
  c.authenticate(); c.resumeTurn();
  const command = { kind: "setReadState", request: crypto.randomUUID(), thread: crypto.randomUUID(),
    expected: { terminal: null, edit: "old" }, operation: "unread" };
  assert.ok(c.transmit(command));
  c.reconnect();
  const fresh = c.socket;
  assert.notEqual(fresh, old);
  assert.equal(old.readyState, 3);
  assert.equal(c.statuses.at(-1), "connecting");
  assert.equal(c.transmit(command), false);
  const events = c.events.length, statuses = c.statuses.length;
  callbacks.open(); callbacks.timeout(); callbacks.close();
  callbacks.message({ data: JSON.stringify({ kind: "readStateResult", thread: command.thread, request: command.request,
    result: { kind: "unavailable", reason: "storage" } }) });
  callbacks.message({ data: "not JSON" });
  assert.equal(c.events.length, events);
  assert.equal(c.statuses.length, statuses);
  assert.equal(fresh.readyState, 1);
  c.reconnect(); // Catch-up is already underway.
  assert.equal(c.socket, fresh);
  c.authenticate();
  assert.deepEqual(c.sent.at(-1), { token: "test", recover: [{ key, seen: 1, restore: false }] });
  callbacks.close(); callbacks.message({ data: JSON.stringify(ready) });
  assert.equal(c.events.at(-1).kind, "resumed");
  assert.equal(c.statuses.length, statuses);
  assert.equal(c.timers.size, 0);
  assert.deepEqual(c.sent.filter(frame => frame.kind), [command]);
});

test("explicit online reconnect preserves the remaining automatic retry budget", t => {
  const c = session(t);
  c.authenticate(); c.close(); c.runTimer(600); c.authenticate();
  c.reconnect(); c.authenticate();
  c.close(); c.runTimer(1200); c.authenticate();
  c.close(); c.runTimer(2400); c.authenticate(); c.close();
  assert.equal(c.statuses.at(-1), "disconnected");
  assert.equal(c.timers.size, 0);
  assert.ok(c.sent.every(frame => !frame.kind));
});

test("Ready exposes typed cosmetic settings separately from unsent drafts", () => {
  const settings = [{ id: crypto.randomUUID(), title: "Build notes", pinned: true, chatInstructions: null }];
  const drafts = { items: [], selected: null, chatSettings: settings, idleDrafts: [], queuedDrafts: [],
    appearance: { theme: "dark", sendKey: "enter", taskbarAttention: "all", hidePinned: false, hideProjects: false, pinnedProjects: [] } };
  const event = { ...ready, drafts };
  assert.deepEqual(socketMessage.parse(event).drafts.chatSettings, settings);
  for (const invalid of [undefined, [{ ...settings[0], id: "invalid" }], [{ ...settings[0], pinned: "yes" }]]) {
    assert.equal(socketMessage.safeParse({ ...event, drafts: { ...drafts, chatSettings: invalid } }).success, false);
  }
  assert.deepEqual(socketMessage.parse({ ...event, drafts: { ...drafts, chatSettings: [] } }).drafts.items, []);
});

test("idle text recovery separates used identities from execution and preserves uncertain text", () => {
  const draft = { thread: crypto.randomUUID(), submission: crypto.randomUUID(), text: "Keep this follow-up" };
  const drafts = { items: [], selected: null, chatSettings: [], idleDrafts: [draft], queuedDrafts: [],
    appearance: { theme: "dark", sendKey: "enter", taskbarAttention: "all", hidePinned: false, hideProjects: false, pinnedProjects: [] } };
  for (const state of ["unused", "used", "unavailable"]) {
    const idleDraftRecovery = [{ thread: draft.thread, submission: draft.submission, state }];
    const decoded = socketMessage.parse({ ...ready, drafts, idleDraftRecovery });
    assert.deepEqual(decoded.drafts.idleDrafts, [draft]);
    assert.deepEqual(decoded.idleDraftRecovery, idleDraftRecovery);
  }
  assert.equal(socketMessage.safeParse({ ...ready, drafts, idleDraftRecovery: [{ ...draft, state: "completed" }] }).success, false);
});

test("Ready, settings refreshes and replayed text cannot keep reconnecting", t => {
  const c = session(t, [0, 0.5, 0.75]);
  c.authenticate();
  c.resumeTurn();
  const preview = { kind: "preview", id: key.id, text: "Partial" };
  c.receive(preview);
  const decision = { kind: "decide", key, step: 1, request: 1, decision: "once" };
  assert.ok(c.transmit(decision));
  c.close();
  for (const delay of [480, 1200, 2640]) {
    assert.equal(c.statuses.at(-1), "waiting");
    assert.equal(c.transmit(decision), false);
    c.runTimer(delay);
    c.authenticate();
    c.receive({ kind: "levels", model: "test", levels: [] });
    c.receive(preview);
    c.close();
  }
  assert.equal(c.statuses.at(-1), "disconnected");
  assert.equal(c.timers.size, 0);
  c.reconnect();
  c.authenticate();
  assert.deepEqual(c.sent.at(-1), { token: "test", recover: [{ key, seen: 1, restore: false }] });
  assert.deepEqual(c.sent.filter(frame => frame.kind), [decision]);

  // New text at the end of the resumed snapshot counts as progress.
  c.receive({ ...preview, text: "Partial reply" });
  c.close();
  c.runTimer(600);
  c.authenticate();
  c.receive({ kind: "stopped", id: key.id });
  c.close();
  c.runTimer(600);
});

test("initial history remains a bounded handshake and only accepts matching completed turns", t => {
  const c = session(t, [], true);
  c.authenticate(false);
  assert.equal(c.sent[0].history, true);
  const input = { thread: crypto.randomUUID(), id: crypto.randomUUID(), project: null,
    prompt: "Saved", model: "test", effort: null, maxTokens: null, mcp: null, instructions: null, quotes: [], files: [], plugins: null };
  c.receive({ kind: "history", turn: { input, elapsedMs: 10, events: [{ kind: "stopped", id: input.id }] } });
  assert.equal(c.events.at(-1).kind, "history");
  assert.equal(c.timers.size, 1);
  c.receive({ kind: "historyComplete" });
  assert.equal(c.timers.size, 0);
  c.receive({ kind: "history", turn: { input, elapsedMs: 10, events: [{ kind: "stopped", id: input.id }] } });
  assert.equal(c.statuses.at(-1), "waiting");
});

test("a cold history frame cannot bind another turn's results or an actionable unfinished turn", t => {
  const c = session(t, [], true);
  c.authenticate(false);
  const input = { thread: crypto.randomUUID(), id: crypto.randomUUID(), project: null,
    prompt: "Saved", model: "test", effort: null, maxTokens: null, mcp: null, instructions: null, quotes: [], files: [], plugins: null };
  c.receive({ kind: "history", turn: { input, elapsedMs: 10, events: [{ kind: "stopped", id: "wrong" }] } });
  assert.equal(c.statuses.at(-1), "waiting");
  assert.equal(c.events.filter(event => event.kind === "history").length, 0);
  c.reconnect();
  c.authenticate(false);
  c.receive({ kind: "history", turn: { input, elapsedMs: 10,
    events: [{ kind: "toolStarted", id: input.id, step: 1, name: "Unfamiliar" }] } });
  assert.equal(c.statuses.at(-1), "waiting");
  assert.equal(c.events.filter(event => event.kind === "history").length, 0);
});

test("new historical turns extend a slow transfer while duplicate frames cannot hide a stall", t => {
  const c = session(t, [], true);
  c.authenticate(false);
  let frame;
  for (let index = 0; index < 3; index++) {
    c.advance(5000);
    const input = { thread: crypto.randomUUID(), id: crypto.randomUUID(), project: null,
      prompt: "Saved", model: "test", effort: null, maxTokens: null, mcp: null, instructions: null, quotes: [], files: [], plugins: null };
    frame = { kind: "history", turn: { input, elapsedMs: 10, events: [{ kind: "stopped", id: input.id }] } };
    c.receive(frame);
    assert.deepEqual(c.statuses, []);
  }
  assert.equal(c.events.filter(event => event.kind === "history").length, 3);
  c.advance(5000);
  c.receive(frame);
  c.advance(1000);
  assert.equal(c.statuses.at(-1), "waiting");
});

test("Ready discovers live work when a cold window has no browser recovery keys", t => {
  const c = session(t, [], true);
  const key = { thread: crypto.randomUUID(), id: crypto.randomUUID() };
  c.authenticate(false, [key]);
  assert.deepEqual(c.sent[0].recover, []);
  c.receive({ kind: "historyComplete" });
  assert.equal(c.timers.size, 1);
  const input = { ...key, project: null, prompt: "Running", model: "test", effort: null, maxTokens: null,
    mcp: null, instructions: null, quotes: [], files: [], plugins: null };
  c.receive({ kind: "resumed", key, resume: { ...resume, id: key.id },
    restore: { input, followUp: "", queue: [], steering: null, elapsedMs: 10 } });
  assert.equal(c.events.at(-1).kind, "resumed");
  assert.equal(c.timers.size, 0);
  assert.deepEqual(c.statuses, []);
});

test("history read failure remains pending and cannot masquerade as a completed handshake", t => {
  const c = session(t, [], true);
  c.authenticate(false);
  c.receive({ kind: "historyError", message: "Saved conversation could not be read." });
  assert.equal(c.events.at(-1).kind, "historyError");
  assert.equal(c.events.some(event => event.kind === "historyComplete"), false);
  c.advance(6000);
  assert.equal(c.statuses.at(-1), "waiting");
});

test("exhausted history retries wait for explicit Reconnect without sending work", t => {
  const c = session(t, [], true);
  c.authenticate(false);
  const input = { thread: crypto.randomUUID(), id: crypto.randomUUID(), project: null,
    prompt: "Saved", model: "test", effort: null, maxTokens: null, mcp: null, instructions: null, quotes: [], files: [], plugins: null };
  const first = { kind: "history", turn: { input, elapsedMs: 10, events: [{ kind: "stopped", id: input.id }] } };
  for (const delay of [600, 1200, 2400, undefined]) {
    c.receive(first);
    c.receive({ kind: "historyError", message: "Could not read the saved conversation." });
    c.close(); // The real server closes after reporting a failed history read.
    if (delay !== undefined) {
      assert.equal(c.statuses.at(-1), "waiting");
      c.runTimer(delay);
      c.authenticate(false);
    }
  }
  assert.equal(c.statuses.at(-1), "disconnected");
  assert.equal(c.timers.size, 0);
  assert.equal(c.sent.length, 4);
  c.advance(10_000);
  assert.equal(c.sent.length, 4, "no hidden automatic retry after budget exhaustion");
  c.reconnect();
  c.reconnect();
  c.authenticate(false);
  c.receive(first);
  c.receive({ kind: "historyComplete" });
  assert.deepEqual(c.statuses.slice(-2), ["disconnected", "connecting"]);
  assert.equal(c.timers.size, 0);
  assert.equal(c.sent.length, 5);
  assert.ok(c.sent.every(command => command.history === true && !command.kind), "only handshakes, no admission or decisions");
  assert.equal(c.events.filter(event => event.kind === "historyComplete").length, 1);
});

test("manual reconnect cancels the waiting retry and idle stability restores its budget", t => {
  const c = session(t);
  c.authenticate();
  c.close();
  c.reconnect();
  c.reconnect();
  c.authenticate();
  c.idle(29_999);
  c.close();
  c.runTimer(1200);
  c.authenticate();
  c.idle(30_000);
  c.close();
  c.runTimer(600);
  c.authenticate();
  assert.equal(c.sent.length, 4);
});

test("initial timeout waits for manual reconnect and invalid events fail closed", t => {
  const c = session(t);
  assert.equal(c.transmit({ kind: "stop", key }), false);
  c.runTimer(6000);
  assert.deepEqual(c.statuses, ["disconnected"]);
  assert.equal(c.timers.size, 0);
  c.reconnect();
  c.authenticate();
  c.receive({ kind: "preview", id: key.id, text: 17 });
  c.runTimer(600);
  c.authenticate();
  c.receive(ready);
  c.runTimer(1200);
  assert.deepEqual(c.events, [ready, ready]);
});


test("replayed previews from two chats with the same turn id do not refill retries", t => {
  const c = session(t);
  c.authenticate();
  const keys = [key, { ...key, thread: "other" }];
  c.resumeTurns(keys);
  const frames = keys.map((key, index) => ({ kind: "turn", key, event: { kind: "preview", id: key.id, text: index ? "B" : "A long preview" } }));
  frames.forEach(c.receive);
  c.close();
  for (const delay of [600, 1200, 2400]) {
    c.runTimer(delay);
    c.authenticate();
    frames.forEach(c.receive);
    c.close();
  }
  assert.equal(c.statuses.at(-1), "disconnected");
});

test("missing recovery responses time out and a mismatched envelope fails closed", t => {
  const c = session(t);
  c.authenticate();
  c.resumeTurns([key, { ...key, thread: "other" }]);
  c.close();
  c.runTimer(600);
  c.receive(ready);
  c.receive({ kind: "resumed", key, resume, restore: null });
  c.runTimer(6000);
  assert.equal(c.statuses.at(-1), "waiting");
  c.runTimer(1200);
  c.authenticate();
  const count = c.events.length;
  c.receive({ kind: "turn", key, event: { kind: "preview", id: "wrong", text: "Invalid" } });
  assert.equal(c.events.length, count);
  assert.equal(c.statuses.at(-1), "waiting");
});
