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
  let control;
  control = chatArchive(state, {
    transmit(command) { sent.push(command); return settings.send; }, pending: id => busy.has(id), writable: () => settings.writable,
    refresh() { control?.sync(); }, select(chat) { selected.push(chat?.id); state.active = chat; },
    container: chat => chat.pinned ? pins : rows, rowsChanged: chat => changes.push(chat.id),
    storageStatus: () => settings.status, retryStorage() {}, fallback: new Node("textarea"),
  });
  return { control, a, b, rows, pins, state, busy, sent, selected, settings, changes, notice: body.children.find(node => node.tag === "aside"),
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
  assert.equal(f.control.archived("a"), false); assert.equal(f.a.button.isConnected, true);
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

test("late confirmation clears only its matching failure notice and preserves storage warnings", async t => {
  const f = fixture(t); f.settings.status = "Archive changes are not saved.";
  f.control.archive("a"); f.timeout(); await setImmediate(); assert.equal(f.notice.hidden, false);
  f.result("a", true); assert.equal(f.notice.hidden, true); assert.deepEqual(f.selected, []);
  assert.equal(archivePicker.host.storageStatus(), "Archive changes are not saved.");
  f.control.ready([], []); f.control.archive("a"); f.timeout(); await setImmediate();
  f.control.archive("b"); f.result("b", true, "Could not archive b."); await setImmediate();
  const message = f.notice.children[0].textContent;
  f.result("a", true); assert.equal(f.notice.hidden, false); assert.equal(f.notice.children[0].textContent, message);
});

test("restore failure leaves membership intact; explicit retry restores without dispatching a model", async t => {
  const f = fixture(t); f.control.ready(["a"], []);
  const first = archivePicker.host.restore("a"); f.result("a", false, "Reconnect to restore.");
  assert.equal(await first, "Reconnect to restore."); assert.equal(f.control.archived("a"), true);
  const second = archivePicker.host.restore("a"); f.result("a", false);
  assert.equal(await second, null); assert.equal(f.control.archived("a"), false);
  assert.ok(f.sent.every(command => command.kind === "setArchive" && command.archived === false));
});
