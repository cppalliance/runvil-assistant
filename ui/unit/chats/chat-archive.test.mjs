import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
const { chatArchive, archiveBlocker } = await loadSource("chats/chat-archive.ts", { "./archived-chats": "./chats/plain-archive-picker.mjs" });
const { composerActions } = await loadSource("composer/composer-actions.ts");

class Node {
  constructor(tag) { this.tag = tag; }
  children = []; textContent = ""; hidden = false;
  get isConnected() { return document.body.contains(this); }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); } }
  prepend(node) { node.remove(); node.parentElement = this; this.children.unshift(node); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  remove() { if (this.parentElement) { const index = this.parentElement.children.indexOf(this); this.parentElement.children.splice(index, 1); this.parentElement = null; } }
  replaceWith(node) { const parent = this.parentElement, index = parent.children.indexOf(this); node.remove(); parent.children.splice(index, 1, node); node.parentElement = parent; this.parentElement = null; }
  closest(tag) { for (let node = this; node; node = node.parentElement) if (node.tag === tag) return node; return null; }
}
function fixture(t) {
  const saved = new Map(["document", "window", "clearTimeout", "archivePicker"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const timers = new Map(); let timerId = 0;
  const body = new Node("body"), rows = new Node("ul"), pins = new Node("ul"); body.append(rows, pins);
  Object.assign(globalThis, { document: { body, createElement: tag => new Node(tag), createComment: () => new Node("comment") },
    window: { setTimeout: run => { const id = ++timerId; timers.set(id, run); return id; } }, clearTimeout: id => timers.delete(id),
  });
  t.after(() => { for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  function chat(id) {
    const row = new Node("li"), button = new Node("button"); button.textContent = id; row.append(button); rows.append(row);
    return { id, button, hasTurns: true, text: "", quotes: [], pinned: false, queue: { messages: [], editing: false, references: [] } };
  }
  const a = chat("a"), b = chat("b");
  const state = { online: true, active: a, chats: [a, b] }, busy = new Set(), sent = [], selected = [], changes = [];
  const settings = { writable: true, send: true, status: "" };
  const notices = [];
  const toasts = { show(options) {
    const notice = { options, closed: false,
      update(next) { if (!this.closed) this.options = next; }, dismiss() { this.closed = true; } };
    notices.push(notice);
    return notice;
  } };
  let control;
  control = chatArchive(state, {
    transmit(command) { sent.push(command); return settings.send; }, pending: id => busy.has(id), writable: () => settings.writable,
    refresh() { control?.sync(); }, select(chat) { selected.push(chat?.id); state.active = chat; },
    container: chat => chat.pinned ? pins : rows, rowsChanged: chat => changes.push(chat.id),
    storageStatus: () => settings.status, retryStorage() {}, fallback: new Node("textarea"),
    toasts,
  });
  return { control, a, b, rows, pins, state, busy, sent, selected, settings, changes, notices,
    notice: () => notices.at(-1),
    action(label) { const action = notices.at(-1).options.actions?.find(action => action.label === label); assert.ok(action, label); action.run(); },
    timeout() { const pending = [...timers.values()]; timers.clear(); pending.forEach(run => run()); },
    result(thread, archived, error = null) { control.receive({ kind: "archiveResult", thread, archived, error }); },
  };
}

test("Archive requires terminal history without transient draft or next-turn context", t => {
  const { a } = fixture(t);
  assert.equal(archiveBlocker(a, false), null);
  assert.match(archiveBlocker(a, true), /running request/u);
  for (const [field, value, pattern] of [
    ["hasTurns", false, /Send a message/u], ["text", " ", /draft/u],
    ["selection", { kind: "reading", files: [] }, /loading/u], ["selection", { kind: "failed", files: [] }, /attachments/u],
    ["selection", { kind: "ready", files: [{}] }, /attachments/u], ["quotes", ["quoted"], /quoted/u],
    ["mcp", "server", /MCP/u], ["instructions", { path: "AGENTS.md" }, /instructions/u],
    ["queue", { messages: [], editing: true, references: [] }, /queued/u],
    ["queue", { messages: [], editing: false, references: [{}] }, /saved queued/u],
  ]) assert.match(archiveBlocker({ ...a, [field]: value }, false), pattern);
});

test("Archive publishes only confirmed membership and locks every composer input route while pending", async t => {
  const f = fixture(t); f.control.archive("a");
  assert.deepEqual(f.sent, [{ kind: "setArchive", thread: "a", archived: true }]);
  assert.equal(f.control.archived("a"), false); assert.equal(f.a.button.isConnected, false);
  assert.equal(f.control.listed("a"), false, "Provisional parking does not publish confirmed membership");
  const actions = composerActions(f.state, undefined, f.control.block("a"), "model", "");
  for (const key of ["writable", "canEdit", "canResume", "canAttach", "canShare", "canChoose"]) assert.equal(actions[key], false, key);
  assert.equal(actions.send, "disabled");
  const live = composerActions(f.state, { chat: f.a, view: { activity: {} } }, f.control.block("a"), "model", "");
  assert.equal(live.send, "stop", "existing work can still be stopped during an uncertain metadata action");
  assert.equal(live.canSteer, false);
  f.result("a", true); await setImmediate();
  assert.equal(f.control.archived("a"), true); assert.equal(f.a.button.isConnected, false);
  assert.deepEqual(f.selected, [undefined]);
});

test("a failed resend cannot clear an earlier unknown archive outcome, and Ready is authoritative", async t => {
  const f = fixture(t); f.control.archive("a"); f.timeout(); await setImmediate();
  assert.match(f.control.block("a").reason, /unconfirmed/u);
  f.settings.send = false; f.control.archive("a"); await setImmediate();
  assert.match(f.control.block("a").reason, /unconfirmed/u);
  f.control.ready([], []); assert.equal(f.control.block("a"), undefined);
  f.result("a", true); assert.equal(f.control.archived("a"), false, "a pre-Ready late result cannot undo reconciliation");
  assert.equal(f.sent.length, 2, "Ready never resends an archive command");
});

test("a refusal after an uncertain retry stays blocked until confirmation and never selects a late result", async t => {
  const f = fixture(t); f.control.archive("a"); f.timeout(); await setImmediate();
  f.control.archive("a"); f.result("a", true, "Another window owns settings."); await setImmediate();
  assert.match(f.control.block("a").reason, /unconfirmed/u);
  f.result("a", true); assert.equal(f.control.archived("a"), true); assert.deepEqual(f.selected, []);
  f.control.ready([], []); assert.equal(f.a.button.isConnected, true);
});

test("parked rows preserve pinned placement and active recovered work stays in the sidebar", t => {
  const f = fixture(t); f.control.ready(["a"], []);
  assert.equal(f.rows.children.filter(node => node.tag === "li").length, 1);
  const row = f.a.button.closest("li"); f.a.pinned = true; f.pins.prepend(row); f.control.sync();
  assert.equal(f.a.button.isConnected, false);
  f.control.ready([], []); assert.equal(row.parentElement, f.pins); assert.equal(f.a.button.isConnected, true);
  f.control.ready(["a"], [{ thread: "a", id: "running" }]);
  assert.equal(f.a.button.isConnected, true, "Ready protection precedes pending controller hydration, even if online is still true");
  f.busy.add("a"); f.control.caughtUp(); f.control.sync();
  f.state.online = false;
  assert.equal(f.control.archived("a"), false); assert.equal(f.a.button.isConnected, true);
  assert.match(f.control.reason("a"), /Reconnect/u);
});

test("late confirmation updates only its matching failure notice and preserves storage warnings", async t => {
  const f = fixture(t); f.settings.status = "Archive changes are not saved.";
  f.control.archive("a"); f.timeout(); await setImmediate(); assert.equal(f.notice().options.tone, "error");
  f.result("a", true); assert.equal(f.notice().options.message, "Archived “a”."); assert.deepEqual(f.selected, []);
  assert.equal(archivePicker.host.storageStatus(), "Archive changes are not saved.");
  f.control.ready([], []); f.control.archive("a"); f.timeout(); await setImmediate();
  f.control.archive("b"); f.result("b", true, "Could not archive b."); await setImmediate();
  const other = f.notice(), message = other.options.message;
  f.result("a", true); assert.equal(other.closed, false); assert.equal(other.options.message, message);
});

test("Undo before acknowledgement waits, restores the same pinned row, and never navigates newer work", t => {
  const f = fixture(t), row = f.a.button.closest("li");
  f.a.pinned = true; f.pins.prepend(row);
  f.control.archive("a");
  f.action("Undo");
  assert.equal(f.sent.length, 1);
  assert.match(f.notice().options.message, /Waiting for archive confirmation/u);
  f.state.active = f.b;
  f.result("a", true);
  assert.deepEqual(f.sent, [
    { kind: "setArchive", thread: "a", archived: true },
    { kind: "setArchive", thread: "a", archived: false },
  ]);
  assert.equal(f.control.archived("a"), true);
  assert.equal(f.control.listed("a"), false);
  assert.equal(f.a.button.isConnected, false);
  f.result("a", false);
  assert.equal(f.control.archived("a"), false);
  assert.equal(f.control.listed("a"), true);
  assert.equal(row.parentElement, f.pins);
  assert.deepEqual(f.selected, []);
  assert.equal(f.state.active, f.b);
  assert.equal(f.notice().options.message, "Restored “a”.");
});

test("View selects its captured chat without restoring or allowing a late acknowledgement to dismiss it", t => {
  const f = fixture(t);
  f.state.active = f.b;
  f.control.archive("a");
  f.action("View");
  assert.deepEqual(f.selected, ["a"]);
  assert.equal(f.sent.length, 1);
  assert.ok(f.control.block("a"));
  f.result("a", true);
  assert.deepEqual(f.selected, ["a"]);
  assert.equal(f.control.archived("a"), true);
});

test("a rejected archive rolls its row back and never sends queued Undo", async t => {
  const f = fixture(t);
  f.control.archive("a"); f.action("Undo");
  f.result("a", true, "Another window owns settings.");
  await setImmediate();
  assert.equal(f.sent.length, 1);
  assert.equal(f.control.listed("a"), true);
  assert.equal(f.control.block("a"), undefined);
  assert.equal(f.a.button.isConnected, true);
  assert.equal(f.notice().options.tone, "error");
  f.action("Retry archiving"); f.result("a", true);
  assert.deepEqual(f.sent.map(command => command.archived), [true, true],
    "A definite rejection completes the old Undo intent before a new archive attempt");
});

test("uncertain Undo reconciles without sending on Ready and offers an explicit exact restore retry", async t => {
  const f = fixture(t);
  f.control.archive("a"); f.action("Undo"); f.timeout();
  await setImmediate();
  assert.equal(f.sent.length, 1);
  assert.match(f.control.block("a").reason, /unconfirmed/u);
  f.control.ready(["a"], []);
  await setImmediate();
  assert.equal(f.sent.length, 1);
  assert.equal(f.notice().options.actions[0].label, "Retry undo");
  f.result("a", true);
  assert.equal(f.sent.length, 1, "A pre-Ready late result cannot trigger queued Undo");
  f.action("Retry undo");
  assert.deepEqual(f.sent.at(-1), { kind: "setArchive", thread: "a", archived: false });
  f.result("a", false);
  assert.equal(f.control.listed("a"), true);
});

test("a failed Undo retains archive authority; retries never send another archive", async t => {
  const f = fixture(t);
  f.control.archive("a"); f.result("a", true); f.action("Undo");
  f.result("a", false, "Restore unavailable."); await setImmediate();
  assert.equal(f.control.archived("a"), true);
  assert.equal(f.notice().options.actions[0].label, "Retry undo");
  f.action("Retry undo"); f.result("a", false);
  assert.deepEqual(f.sent.map(command => command.archived), [true, false, false]);
  assert.equal(f.control.archived("a"), false);
});

test("a late archive receipt after timeout does not automatically run a queued Undo", async t => {
  const f = fixture(t);
  f.control.archive("a"); f.action("Undo"); f.timeout(); await setImmediate();
  f.result("a", true);
  assert.equal(f.sent.length, 1);
  assert.equal(f.notice().options.actions[0].label, "Undo");
  f.action("Undo");
  assert.equal(f.sent.length, 2);
  assert.equal(f.sent[1].archived, false);
});

test("reconnect does not revive a dismissed definite failure or a completed restore", async t => {
  const f = fixture(t);
  f.settings.send = false; f.control.archive("a"); await setImmediate();
  const failed = f.notice(), count = f.notices.length;
  failed.dismiss(); f.control.ready([], []);
  assert.equal(f.notices.length, count);
  assert.equal(failed.closed, true);
  f.settings.send = true; f.control.archive("a"); f.result("a", true); f.action("Undo"); f.result("a", false);
  const restored = f.notice(), restoredCount = f.notices.length;
  restored.dismiss(); f.control.ready([], []);
  assert.equal(f.notices.length, restoredCount);
  assert.equal(restored.closed, true);
});

test("dismissed success stays dismissed, but a later failure is a new notice and stale actions are inert", async t => {
  const f = fixture(t);
  f.control.archive("a");
  const first = f.notice(), staleUndo = first.options.actions[0].run;
  first.dismiss(); f.result("a", true);
  assert.equal(f.notices.length, 1);
  assert.equal(first.closed, true);
  f.control.ready([], []); f.control.archive("a");
  const next = f.notice(); staleUndo();
  assert.match(next.options.message, /^Archiving/u);
  assert.equal(f.sent.length, 2);
  next.dismiss(); f.result("a", true, "Not accepted."); await setImmediate();
  assert.equal(f.notice().closed, false);
  assert.equal(f.notice().options.tone, "error");
  const retry = f.notice().options.actions[0].run;
  f.control.forget("a"); retry();
  assert.equal(f.sent.length, 2);
});

test("restore failure leaves membership intact; explicit retry restores without dispatching a model", async t => {
  const f = fixture(t); f.control.ready(["a"], []);
  const first = archivePicker.host.restore("a"); f.result("a", false, "Reconnect to restore.");
  assert.equal(await first, "Reconnect to restore."); assert.equal(f.control.archived("a"), true);
  const second = archivePicker.host.restore("a"); f.result("a", false);
  assert.equal(await second, null); assert.equal(f.control.archived("a"), false);
  assert.ok(f.sent.every(command => command.kind === "setArchive" && command.archived === false));
});
