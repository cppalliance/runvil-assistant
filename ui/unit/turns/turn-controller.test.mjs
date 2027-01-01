import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { turnController } = await loadSource("turns/turn-controller.ts", {
  "./transcript": "./turns/streaming-answer-stub.mjs",
  "./attachment": "./plain-turn.mjs",
  "./markdown": "./turns/streaming-answer-stub.mjs",
});
const { FollowUps } = await loadSource("composer/follow-ups.ts");
const key = { thread: crypto.randomUUID(), id: crypto.randomUUID() };
const stop = { kind: "stop", key };
const save = { kind: "rememberFollowUp", key, text: "", queue: [] };
let paintFrame;
function receive(controller, event, turnKey = key) { controller.receive({ kind: "turn", key: { ...turnKey, id: event.id }, event }); }
const resume = through => ({ id: key.id, approval: null, approvalsForTurn: false, steering: null, through });

beforeEach(t => {
  const frameNames = ["requestAnimationFrame", "cancelAnimationFrame"];
  const frameGlobals = new Map(frameNames.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  let id = 0;
  const frames = new Map();
  globalThis.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
  globalThis.cancelAnimationFrame = frame => frames.delete(frame);
  paintFrame = () => {
    const callbacks = [...frames.values()]; frames.clear();
    for (const callback of callbacks) callback();
  };
  t.after(() => { for (const [name, descriptor] of frameGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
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

test("draft steering rolls back only the unsent row and intentionally pauses older work", () => {
  const s = open();
  const chat = s.workspace.active;
  chat.text = "Exact draft";
  const older = chat.queue.add({ prompt: "Older", files: [], quotes: [], plugins: null });
  const message = { prompt: chat.text, files: [], quotes: [], plugins: null };
  s.failWrites();
  assert.equal(s.controller.steerDraft(message), false);
  assert.equal(chat.text, "Exact draft");
  assert.deepEqual(chat.queue.messages, [older]);
  assert.equal(chat.queue.steering, undefined);
  assert.equal(chat.queue.paused, "Queue paused");
  assert.equal(s.queued.filter(entry => entry[0] === "submitted").length, 0);
  assert.equal(s.sent.filter(command => command.kind === "steer").length, 1);
  assert.equal(s.controller.steerDraft(message), false);
  assert.equal(s.sent.filter(command => command.kind === "steer").length, 1);
});

test("draft steering retains one identity through reconnect admission without resending", () => {
  const s = open();
  s.controller.current.view.steer = () => {};
  const chat = s.workspace.active;
  chat.text = "Keep draft until caller clears it";
  const message = { prompt: "Correction", files: [], quotes: [], plugins: null };
  assert.equal(s.controller.steerDraft(message), true);
  const row = chat.queue.messages[0];
  assert.equal(chat.text, "Keep draft until caller clears it");
  assert.equal(chat.queue.steering, row);
  assert.equal(s.controller.steerDraft(message), false);
  s.controller.disconnected();
  s.controller.resumed({ key, resume: { ...resume(1), steering: row.id } });
  assert.equal(s.sent.filter(command => command.kind === "steer").length, 1);
  receive(s.controller, { kind: "steered", id: key.id, request: row.id, text: message.prompt });
  assert.deepEqual(chat.queue.messages, []);
  assert.equal(chat.queue.steering, undefined);
});

test("draft steering rechecks active chat, blocks, attachments and plugin intent before allocating an identity", () => {
  const s = open();
  const chat = s.workspace.active;
  const message = { prompt: "Correction", files: [], quotes: [], plugins: null };
  for (const variant of [{ ...message, files: [{}] }, { ...message, quotes: ["quote"] }, { ...message, plugins: ["other"] }]) {
    assert.equal(s.controller.steerDraft(variant), false);
  }
  s.workspace.block = { kind: "deletion" };
  assert.equal(s.controller.steerDraft(message), false);
  delete s.workspace.block;
  s.workspace.active = { id: "different" };
  assert.equal(s.controller.steerDraft(message), false);
  assert.deepEqual(chat.queue.messages, []);
  assert.equal(s.sent.filter(command => command.kind === "steer").length, 0);
});

test("preview batching resets at replay and flushes the newest source before failure", () => {
  const { controller } = open();
  const answer = controller.current.view.answer;
  receive(controller, { kind: "preview", id: key.id, text: "stale **prefix**" });
  assert.equal(answer.source, undefined);
  controller.disconnected();
  controller.resumed({ key, resume: resume(0) });
  receive(controller, { kind: "preview", id: key.id, text: "# Replayed\n" });
  receive(controller, { kind: "preview", id: key.id, text: "- complete source" });
  receive(controller, { kind: "failed", id: key.id, message: "Connection failed" });
  assert.equal(answer.source, "# Replayed\n- complete source");
  assert.equal(controller.current, undefined);
});

test("a deferred preview belongs to its original chat after the selected chat changes", () => {
  const { controller, workspace } = open();
  const pending = controller.current;
  receive(controller, { kind: "preview", id: key.id, text: "Background answer" });
  workspace.active = { id: "another-chat" };
  paintFrame();
  assert.equal(pending.view.answer.source, "Background answer");
  assert.equal(controller.current, undefined);
  receive(controller, { kind: "stopped", id: key.id });
  assert.equal(controller.all.length, 0);
});

// Start each window at Ready, just before the restored chat is selected.
function open(turnKey = key, through = 0, restore = true) {
  const workspace = { online: true, chats: [] };
  const sent = [], observed = [], submitted = [], queued = [], references = [], restoredPrompts = [], rendered = [];
  const submission = crypto.randomUUID();
  let writable = true;
  const controller = turnController(workspace, {
    composerBlock: () => workspace.block,
    idle: { submission: () => submission, sent: key => submitted.push(key), observed: key => observed.push(key) },
    queued: { submitted: (thread, message) => queued.push(["submitted", thread, message]),
      observedInput: key => queued.push(["input", key]), observedSteered: (...args) => queued.push(["steered", ...args]),
      recovered: thread => queued.push(["recovered", thread]), references: () => references },
    addChat: draft => {
      const existing = workspace.chats.find(chat => chat.id === draft.id);
      if (existing) return existing;
      const chat = { ...draft, button: { classList: { contains: () => false } }, queue: new FollowUps(), history: { record() {} }, body: { append() {} } };
      workspace.chats.push(chat);
      return chat;
    },
    transmit(command) { sent.push(command); return writable; },
    rendered: (key, source) => rendered.push([key, source]),
    prompt: { focus() {} }, transcript: {}, messages: { append() {} }, modelFor: () => "test", refresh() {}, shouldFollow: () => false, restorePrompt: turn => { restoredPrompts.push(turn.prompt); return false; }, retractRetryDraft() {},
  });
  const input = { ...turnKey, prompt: "Check", model: "test", effort: null, project: null,
    mcp: null, instructions: null, files: [], quotes: [], plugins: null };
  if (restore) workspace.active = controller.resumed({
    key: turnKey,
    restore: { input, followUp: "", queue: [], steering: null, elapsedMs: 50 },
    resume: { ...resume(through), id: turnKey.id },
  });
  return { controller, sent, workspace, observed, submitted, submission, queued, references, restoredPrompts, rendered,
    failWrites() { writable = false; } };
}

test("only accepted terminal rendering notifies read state, with replay distinguished from live completion", () => {
  const replay = open(key, 1);
  receive(replay.controller, { kind: "stopped", id: key.id });
  assert.deepEqual(replay.rendered, [[key, "replay"]]);
  receive(replay.controller, { kind: "stopped", id: key.id });
  assert.equal(replay.rendered.length, 1);
  const liveKey = { thread: crypto.randomUUID(), id: crypto.randomUUID() }, live = open(liveKey, 0);
  receive(live.controller, { kind: "preview", id: liveKey.id, text: "Uncommitted fragment" }, liveKey);
  assert.deepEqual(live.rendered, []);
  receive(live.controller, { kind: "failed", id: liveKey.id, message: "Failed" }, liveKey);
  assert.deepEqual(live.rendered, [[liveKey, "live"]]);
  const missingKey = { thread: crypto.randomUUID(), id: crypto.randomUUID() }, missing = open(missingKey, 0);
  missing.controller.resumed({ key: missingKey, restore: null, resume: null });
  assert.deepEqual(missing.rendered, [], "Lost connection alone is not a committed terminal");
});

test("direct Send keeps the saved identity while socket success and Failed never prove admission", () => {
  const { controller, workspace, sent, observed, submitted, submission } = open();
  receive(controller, { kind: "stopped", id: key.id });
  observed.length = 0;
  const message = { prompt: "Next message", files: [], quotes: [], plugins: null };
  assert.equal(controller.submit(workspace.active, message), true);
  assert.equal(sent.at(-1).id, submission);
  assert.deepEqual(submitted, [{ thread: key.thread, id: submission }]);
  assert.deepEqual(observed, []);
  const next = { thread: key.thread, id: submission };
  receive(controller, { kind: "preview", id: submission, text: "partial" }, next);
  receive(controller, { kind: "failed", id: submission, message: "Rejected before admission" }, next);
  assert.deepEqual(observed, []);
});

test("queued submission keeps its captured ID and an unconfirmed failure stays out of the composer", () => {
  const s = open();
  receive(s.controller, { kind: "stopped", id: key.id });
  const chat = s.workspace.active;
  chat.queue.add({ prompt: "Waiting instruction", files: [], quotes: [], plugins: null });
  const message = chat.queue.messages[0];
  chat.queue.pause(false);
  s.restoredPrompts.length = 0;
  s.controller.resumeQueue();
  const sent = s.sent.findLast(command => command.kind === "askQueued");
  assert.equal(sent.input.id, message.id);
  assert.notEqual(sent.input.id, s.submission);
  assert.deepEqual(s.queued.at(-1), ["submitted", chat.id, message]);
  assert.deepEqual(s.submitted, [], "A queued attempt cannot rotate the unrelated idle composer identity");
  s.references.push({ message: { id: message.id, text: message.prompt, plugins: null }, reference: true });
  s.controller.disconnected();
  assert.deepEqual(s.restoredPrompts, []);
  receive(s.controller, { kind: "failed", id: message.id, message: "Admission unknown" }, { thread: chat.id, id: message.id });
  assert.deepEqual(s.restoredPrompts, [], "Unconfirmed queued input remains an explicit reference rather than editable retry text");
  assert.equal(s.queued.filter(event => event[0] === "input" && event[1].id === message.id).length, 0);
});

test("failed queued transmission retains the waiting row without receipt, marker or displayed work", () => {
  const s = open(); receive(s.controller, { kind: "stopped", id: key.id });
  const chat = s.workspace.active;
  chat.queue.add({ prompt: "Not sent", files: [], quotes: [], plugins: null });
  const waiting = chat.queue.messages[0];
  s.queued.length = 0; s.failWrites();
  s.controller.resumeQueue();
  assert.equal(chat.queue.messages[0], waiting);
  assert.equal(s.controller.all.length, 0);
  assert.deepEqual(s.queued, []);
  assert.deepEqual(s.submitted, []);
  assert.deepEqual(JSON.parse(sessionStorage.getItem("runvil.pendingTurn") ?? "[]"), []);
});

test("a discovered active key supersedes a stale marker without releasing recovery or losing draft edits", () => {
  const { controller, workspace } = open(key, 0, false);
  sessionStorage.setItem("runvil.pendingTurn", JSON.stringify([key]));
  controller.recovery(false);
  const draft = { id: key.thread, text: "Before Ready", model: "test", effort: null, project: null,
    queue: new FollowUps(), history: { record() {} }, body: { append() {} } };
  workspace.chats.push(draft);
  const active = { ...key, id: crypto.randomUUID() };
  controller.ready([active]);
  draft.text = "Edited while recovering";
  assert.deepEqual(controller.recovery(true), { recover: [{ key: active, seen: 0, restore: true }] });
  assert.equal(controller.resumed({ key, resume: null, restore: null }), undefined);
  assert.equal(controller.recovering, true);
  const input = { ...active, prompt: "Current task", model: "test", effort: null, project: null,
    mcp: null, instructions: null, files: [], quotes: [] };
  controller.resumed({ key: active, restore: { input, followUp: "Older server draft", queue: [], steering: null, elapsedMs: 10 },
    resume: { ...resume(0), id: active.id } });
  assert.equal(controller.recovering, false);
  assert.equal(draft.text, "Edited while recovering");
  assert.equal(controller.all.length, 1);
  assert.deepEqual(controller.all[0].key, active);
  // A delayed obsolete response cannot replace the active turn either.
  controller.resumed({ key, restore: { input: { ...input, ...key }, followUp: "Stale", queue: [], steering: null, elapsedMs: 10 },
    resume: resume(0) });
  assert.deepEqual(controller.all[0].key, active);
  assert.equal(draft.text, "Edited while recovering");
});

test("Stop retries once after the replay boundary and a second loss enables manual Stop", () => {
  const { controller, sent } = open();
  controller.stopTurn();
  controller.disconnected();
  controller.resumed({ key,  resume: resume(1) });
  receive(controller, { kind: "preview", id: key.id, text: "Partial" });
  receive(controller, { kind: "blocked", id: "stale", reason: "Old turn" });
  assert.deepEqual(controller.recovery(true), { recover: [{ key, seen: 0, restore: false }] });
  assert.deepEqual(sent, [stop, save]);
  receive(controller, { kind: "blocked", id: key.id, reason: "Skipped" });
  assert.deepEqual(sent, [stop, save, stop]);
  controller.disconnected();
  controller.resumed({ key,  resume: resume(1) });
  assert.deepEqual(sent, [stop, save, stop, save]);
  controller.stopTurn();
  assert.deepEqual(sent, [stop, save, stop, save, stop]);
});

test("a terminal replay cancels the retry without another submission", () => {
  const { controller, sent } = open();
  controller.stopTurn();
  controller.disconnected();
  controller.resumed({ key,  resume: resume(1) });
  receive(controller, { kind: "stopped", id: key.id });
  assert.equal(controller.current, undefined);
  assert.deepEqual(sent, [stop, save]);
});

test("a reloaded Stop is spent once for the exact chat and turn", () => {
  open().controller.stopTurn();
  assert.deepEqual(open({ ...key, thread: crypto.randomUUID() }).sent, []);
  assert.deepEqual(open({ ...key, id: crypto.randomUUID() }).sent, []);
  const { controller, sent } = open(key, 1);
  assert.deepEqual(sent, []);
  receive(controller, { kind: "blocked", id: key.id, reason: "Skipped" });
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
  receive(controller, { kind: "toolStarted", id: key.id, step: 1, name: "Unfamiliar" });
  receive(controller, { kind: "toolProgress", id: key.id, step: 1, text: "Preparing" });
  assert.equal(controller.recovery(true).recover[0].seen, 1);
  receive(controller, { kind: "permission", id: key.id, step: 1, request: 2, action: "Publish", target: "draft", details: [], automatic: false });
  const question = controller.current.view.activity.question;
  assert.equal(question.decide("once"), true);
  assert.deepEqual(sent.at(-1), { kind: "decide", key, step: 1, request: 2, decision: "once" });
  assert.equal(controller.recovery(true).recover[0].seen, 2);
});

test("replay offers only the server's exact outstanding question", () => {
  const { controller } = open(key, 3);
  controller.resumed({ key,  resume: { ...resume(3), approval: { step: 1, request: 2 } } });
  receive(controller, { kind: "toolStarted", id: key.id, step: 1, name: "Unknown" });
  const request = { kind: "permission", id: key.id, step: 1, action: "Invoke", target: "target", details: [], automatic: false };
  receive(controller, { ...request, request: 1 });
  assert.equal(controller.current.view.activity.question.decide, undefined);
  receive(controller, { ...request, request: 2 });
  assert.equal(typeof controller.current.view.activity.question.decide, "function");
});


test("same turn id in separate chats keeps decisions, Stop, and replay cursors independent", () => {
  const { controller, sent, workspace } = open();
  const first = workspace.active;
  const secondKey = { ...key, thread: crypto.randomUUID() };
  const second = controller.resumed({ key: secondKey, resume: resume(0), restore: {
    input: { ...secondKey, prompt: "Other chat", model: "test", effort: null, project: null, mcp: null, instructions: null, files: [], quotes: [] },
    followUp: "B draft", queue: [], steering: null, elapsedMs: 0,
  } });
  for (const turnKey of [key, secondKey]) {
    receive(controller, { kind: "toolStarted", id: key.id, step: 1, name: "Unknown" }, turnKey);
    receive(controller, { kind: "permission", id: key.id, step: 1, request: 1, action: "Invoke", target: turnKey.thread, details: [], automatic: false }, turnKey);
  }
  const a = controller.current;
  assert.equal(a.chat, first);
  workspace.active = second;
  const b = controller.current;
  assert.notEqual(a, b);
  assert.equal(a.view.activity.question.decide("once"), false);
  assert.equal(b.view.activity.question.decide("deny"), true);
  assert.deepEqual(sent.at(-1).key, secondKey);
  workspace.active = first;
  controller.stopTurn();
  assert.deepEqual(sent.at(-1), stop);
  receive(controller, { kind: "stopped", id: key.id });
  workspace.active = second;
  assert.equal(controller.current, b);
  assert.deepEqual(controller.recovery(true), { recover: [{ key: secondKey, seen: 2, restore: false }] });
  assert.equal(second.text, "B draft");
});

test("turn scope is exact, confirmed only by its marker, and reconnect never resends the decision", () => {
  const s = open();
  receive(s.controller, { kind: "toolStarted", id: key.id, step: 1, name: "Read" });
  receive(s.controller, { kind: "permission", id: key.id, step: 1, request: 2, action: "Read", target: "A", details: [], automatic: false });
  const view = s.controller.current.view.activity;
  const decide = view.question.decide;
  assert.equal(decide("turn"), true);
  assert.deepEqual(s.sent.at(-1), { kind: "decide", key, step: 1, request: 2, decision: "turn" });
  assert.equal(view.scope, undefined);
  receive(s.controller, { kind: "permissionResolved", id: key.id, step: 1, request: 2, approved: true });
  assert.equal(view.scope, undefined);
  assert.equal(decide("turn"), false, "resolved callbacks cannot dispatch a later broader choice");
  const marker = { kind: "approvalsForTurn", id: key.id, step: 1, request: 2 };
  receive(s.controller, marker);
  assert.deepEqual(view.scope, { event: marker, live: true });
  assert.equal(s.controller.recovery(true).recover[0].seen, 4);
  s.controller.disconnected();
  s.controller.resumed({ key, resume: { ...resume(4), approvalsForTurn: true } });
  assert.equal(view.resumed.scope.approvalsForTurn, true);
  assert.equal(view.resumed.live, true);
  assert.equal(s.sent.filter(command => command.kind === "decide").length, 1);
});

test("replayed scope never grants itself and background, offline or stopped callbacks cannot decide", () => {
  const s = open(key, 1), marker = { kind: "approvalsForTurn", id: key.id, step: 1, request: 1 };
  receive(s.controller, marker);
  assert.deepEqual(s.controller.current.view.activity.scope, { event: marker, live: false });
  assert.equal(s.controller.current.view.activity.resumed.scope.approvalsForTurn, false);
  receive(s.controller, { kind: "toolStarted", id: key.id, step: 2, name: "Read" });
  receive(s.controller, { kind: "permission", id: key.id, step: 2, request: 1, action: "Read", target: "A", details: [], automatic: false });
  const decide = s.controller.current.view.activity.question.decide, chat = s.workspace.active;
  s.workspace.active = undefined;
  assert.equal(decide("turn"), false);
  s.workspace.active = chat; s.workspace.online = false;
  assert.equal(decide("turn"), false);
  s.workspace.online = true; s.controller.stopTurn();
  assert.equal(decide("turn"), false);
  assert.equal(s.sent.filter(command => command.kind === "decide").length, 0);
});

test("Stop reconnect reconciles scope before guarding review and spends its retry only at the replay boundary", () => {
  for (const approvalsForTurn of [true, false]) {
    const s = open(), view = s.controller.current.view.activity, calls = [];
    view.resume = (scope, live) => calls.push(["resume", scope.approvalsForTurn, live]);
    view.stop = () => calls.push(["stop"]);
    receive(s.controller, { kind: "approvalsForTurn", id: key.id, step: 1, request: 1 });
    s.controller.stopTurn(); s.controller.disconnected(); calls.length = 0;
    s.controller.resumed({ key, resume: { ...resume(2), approvalsForTurn: approvalsForTurn } });
    assert.deepEqual(calls, [["resume", approvalsForTurn, false], ["stop"]]);
    assert.equal(s.sent.filter(command => command.kind === "stop").length, 1);
    receive(s.controller, { kind: "blocked", id: key.id, step: 2, reason: "Stopped before next tool" });
    assert.equal(s.sent.filter(command => command.kind === "stop").length, 2);
    assert.equal(s.sent.filter(command => command.kind === "decide").length, 0);
    receive(s.controller, { kind: "stopped", id: key.id });
    assert.equal(s.sent.filter(command => command.kind === "stop").length, 2);
  }
});
