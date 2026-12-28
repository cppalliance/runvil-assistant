import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "./load-source.mjs";

const { turnController } = await loadSource("turn-controller.ts", {
  "./transcript": "./plain-turn.mjs",
  "./attachment": "./plain-turn.mjs",
});
const { FollowUps } = await loadSource("follow-ups.ts");
const key = { thread: crypto.randomUUID(), id: crypto.randomUUID() };
const stop = { kind: "stop", key };
const save = { kind: "rememberFollowUp", key, text: "", queue: [] };
const resume = through => ({ id: key.id, approval: null, steering: null, through });

beforeEach(t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map();
  const storage = {
    setItem: (name, value) => values.set(name, value),
    getItem: name => values.get(name) ?? null,
    removeItem: name => values.delete(name),
  };
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else delete globalThis.sessionStorage;
  });
});

// Start each window at Ready, just before the restored chat is selected.
function open(turnKey = key, through = 0) {
  const workspace = { online: true };
  const sent = [];
  const controller = turnController(workspace, {
    addChat: draft => ({ ...draft, queue: new FollowUps(), history: { record() {} }, body: { append() {} } }),
    transmit(command) { sent.push(command); return true; },
    prompt: { focus() {} }, refresh() {}, shouldFollow: () => false, restorePrompt: () => false, retractRetryDraft() {},
  });
  const input = { ...turnKey, prompt: "Check", model: "test", effort: null, project: null,
    mcp: null, instructions: null, files: [], quotes: [] };
  workspace.active = controller.ready({
    restore: { input, followUp: "", queue: [], steering: null, elapsedMs: 50 },
    resume: { ...resume(through), id: turnKey.id },
  });
  return { controller, sent };
}

test("Stop retries once after the replay boundary and a second loss enables manual Stop", () => {
  const { controller, sent } = open();
  controller.stopTurn();
  controller.disconnected();
  controller.ready({ resume: resume(1) });
  controller.receive({ kind: "preview", id: key.id, text: "Partial" });
  controller.receive({ kind: "blocked", id: "stale", reason: "Old turn" });
  assert.deepEqual(controller.recovery(true), { recover: key, seen: 0, restore: false });
  assert.deepEqual(sent, [stop, save]);
  controller.receive({ kind: "blocked", id: key.id, reason: "Skipped" });
  assert.deepEqual(sent, [stop, save, stop]);
  controller.disconnected();
  controller.ready({ resume: resume(1) });
  assert.deepEqual(sent, [stop, save, stop, save]);
  controller.stopTurn();
  assert.deepEqual(sent, [stop, save, stop, save, stop]);
});

test("a terminal replay cancels the retry without another submission", () => {
  const { controller, sent } = open();
  controller.stopTurn();
  controller.disconnected();
  controller.ready({ resume: resume(1) });
  controller.receive({ kind: "stopped", id: key.id });
  assert.equal(controller.current, undefined);
  assert.deepEqual(sent, [stop, save]);
});

test("a reloaded Stop is spent once for the exact chat and turn", () => {
  open().controller.stopTurn();
  assert.deepEqual(open({ ...key, thread: crypto.randomUUID() }).sent, []);
  assert.deepEqual(open({ ...key, id: crypto.randomUUID() }).sent, []);
  const { controller, sent } = open(key, 1);
  assert.deepEqual(sent, []);
  controller.receive({ kind: "blocked", id: key.id, reason: "Skipped" });
  assert.deepEqual(sent, [stop]);
  assert.deepEqual(open().sent, []);
});

test("a read-only retry marker leaves manual Stop available after reload", () => {
  open().controller.stopTurn();
  sessionStorage.removeItem = () => { throw new Error("Read-only"); };
  const { controller, sent } = open();
  assert.deepEqual(sent, []);
  controller.stopTurn();
  assert.deepEqual(sent, [stop]);
});


test("progress is provisional and a decision includes the exact granular request", () => {
  const { controller, sent } = open();
  controller.receive({ kind: "toolStarted", id: key.id, step: 1, name: "Unfamiliar" });
  controller.receive({ kind: "toolProgress", id: key.id, step: 1, text: "Preparing" });
  assert.equal(controller.recovery(true).seen, 1);
  controller.receive({ kind: "permission", id: key.id, step: 1, request: 2, action: "Publish", target: "draft", details: [], automatic: false });
  const question = controller.current.view.activity.question;
  assert.equal(question.decide("once"), true);
  assert.deepEqual(sent.at(-1), { kind: "decide", key, step: 1, request: 2, decision: "once" });
  assert.equal(controller.recovery(true).seen, 2);
});

test("replay offers only the server's exact outstanding question", () => {
  const { controller } = open(key, 3);
  controller.ready({ resume: { ...resume(3), approval: { step: 1, request: 2 } } });
  controller.receive({ kind: "toolStarted", id: key.id, step: 1, name: "Unknown" });
  const request = { kind: "permission", id: key.id, step: 1, action: "Invoke", target: "target", details: [], automatic: false };
  controller.receive({ ...request, request: 1 });
  assert.equal(controller.current.view.activity.question.decide, undefined);
  controller.receive({ ...request, request: 2 });
  assert.equal(typeof controller.current.view.activity.question.decide, "function");
});
