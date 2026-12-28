import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./load-source.mjs";

const { connect } = await loadSource("connection.ts");
const key = { thread: "chat", id: "turn" };
const resume = { id: key.id, through: 1, approval: null, steering: null };
const ready = {
  kind: "ready", approvalsDisabled: false, projects: [], unsaved: false,
  providers: [], models: {}, drafts: null,
};

function session(t, jitter = []) {
  const timers = new Map();
  const sent = [], statuses = [], events = [];
  let now = 0, sequence = 0, socket;
  let recover = [];
  t.mock.method(Math, "random", () => jitter.shift() ?? 0.5);
  globalThis.window = {
    assistantToken: "test", location: { href: "http://localhost/" },
    performance: { now: () => now },
    setTimeout(run, ms) {
      timers.set(++sequence, { run, ms });
      return sequence;
    },
    clearTimeout(id) { timers.delete(id); },
    WebSocket: class {
      static OPEN = 1;
      readyState = 1;
      constructor() { socket = this; }
      send(text) { sent.push(JSON.parse(text)); }
      close() { this.readyState = 3; this.onclose(); }
    },
  };
  t.after(() => { delete globalThis.window; });
  const client = connect(event => events.push(event), state => statuses.push(state),
    () => ({ recover: recover.map(key => ({ key, seen: 1, restore: false })) }));
  const receive = event => socket.onmessage({ data: JSON.stringify(["preview", "stopped"].includes(event.kind) ? { kind: "turn", key: { ...key, id: event.id }, event } : event) });
  return {
    ...client, sent, events, statuses, timers, receive,
    close() { socket.close(); },
    resumeTurn() { recover = [key]; },
    resumeTurns(keys) { recover = keys; },
    authenticate() {
      socket.onopen();
      receive(ready);
      for (const key of recover) receive({ kind: "resumed", key, resume: { ...resume, id: key.id }, restore: null });
      assert.equal(timers.size, 0);
    },
    idle(ms) { now += ms; },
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
