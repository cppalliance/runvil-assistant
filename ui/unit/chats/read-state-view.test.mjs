import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { readStateView, chatReadActions } = await loadSource("chats/read-state-view.ts");
const { markApproval, markUnread } = await loadSource("chats/sidebar.ts");

class Node {
  children = []; attributes = new Map(); classes = new Set(); hidden = false; inert = false; visible = true;
  classList = { contains: name => this.classes.has(name), toggle: (name, value) => value ? this.classes.add(name) : this.classes.delete(name) };
  append(...items) { for (const item of items) { item.parentElement = this; this.children.push(item); } }
  contains(node) { return this.children.includes(node); }
  closest() { return this.main; }
  checkVisibility() { return this.visible; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  focus() {}
}
function fixture(t) {
  const listeners = new Map(), observers = [];
  const main = new Node(), transcript = new Node(), body = new Node(), dialog = new Node(), retry = new Node();
  transcript.main = main;
  const chat = { id: "chat", button: new Node(), body: new Node() };
  const workspace = { chats: [chat], active: undefined };
  const state = { caughtUp: false, focused: true, hidden: false, modal: false, overlay: false };
  const prior = { document: globalThis.document, window: globalThis.window, MutationObserver: globalThis.MutationObserver };
  globalThis.window = { addEventListener: (name, run) => listeners.set(name, run) };
  globalThis.document = { body, createElement: () => new Node(), get hidden() { return state.hidden; }, hasFocus: () => state.focused,
    querySelector: () => state.modal ? dialog : null, querySelectorAll: () => [dialog], addEventListener: (name, run) => listeners.set(name, run) };
  globalThis.MutationObserver = class { constructor(run) { observers.push(run); } observe() {} };
  const commands = [];
  const ui = readStateView(workspace, transcript, {
    transmit: command => { commands.push(command); return true; }, caughtUp: () => state.caughtUp,
    historyError: () => state.error, overlay: () => state.overlay, refresh() {}, retry, prompt: new Node(), reconnect() {},
  });
  t.after(() => { ui.disconnected(); for (const [name, value] of Object.entries(prior)) {
    if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
  } });
  const ready = (terminal = "terminal", attention = "reminder") => ui.ready({ states: [{ kind: "available", thread: chat.id, attention,
    revision: { terminal, edit: "edit" } }] });
  const open = (source = "open") => ui.select(chat.id, source, () => { workspace.active = chat; transcript.append(chat.body); });
  return { ui, state, chat, workspace, transcript, main, commands, listeners, observers, body, dialog, retry, ready, open };
}

test("explicit opening waits for exact history rendering, while restored selection never acknowledges", t => {
  const f = fixture(t); f.ready(); f.transcript.hidden = true; f.open();
  f.state.caughtUp = true; f.ui.sync(); assert.equal(f.commands.length, 0);
  f.ui.rendered({ thread: "chat", id: "different" }, "history"); assert.equal(f.commands.length, 0);
  f.ui.rendered({ thread: "chat", id: "terminal" }, "history");
  assert.equal(f.commands.length, 1); assert.equal(f.commands[0].expected.terminal, "terminal");
  f.ui.disconnected(); f.ready("next"); f.open("restore");
  f.ui.rendered({ thread: "chat", id: "next" }, "history"); assert.equal(f.commands.length, 1);
});

test("actual visibility losses cancel waiting intent and returning cannot acknowledge it", t => {
  const f = fixture(t); f.state.caughtUp = true;
  const losses = [
    [() => { f.state.focused = false; }, () => { f.state.focused = true; }, () => f.listeners.get("blur")()],
    [() => { f.state.hidden = true; }, () => { f.state.hidden = false; }, () => f.listeners.get("visibilitychange")()],
    [() => { f.state.modal = true; }, () => { f.state.modal = false; }, () => f.observers[0]()],
    [() => { f.main.inert = true; }, () => { f.main.inert = false; }, () => f.ui.sync()],
    [() => { f.state.overlay = true; }, () => { f.state.overlay = false; }, () => f.ui.sync()],
  ];
  losses.forEach(([lose, regain, notify], i) => {
    const terminal = String(i); f.ready(terminal); f.open(); lose(); notify(); regain(); f.ui.sync();
    f.ui.rendered({ thread: "chat", id: terminal }, "history"); assert.equal(f.commands.length, 0);
  });
});

test("unknown states remain distinguishable and notices follow an open modal without owning receipts", t => {
  const f = fixture(t); f.ui.sync();
  assert.match(f.chat.button.getAttribute("aria-description"), /loading/);
  f.state.caughtUp = true; f.ready();
  assert.equal(f.chat.button.getAttribute("aria-description"), "Marked unread");
  f.ui.mark("chat", "read");
  assert.equal(f.chat.button.classList.contains("unread"), true);
  assert.match(f.chat.button.getAttribute("aria-description"), /Saving/);
  f.state.modal = true; f.observers[0]();
  const notice = f.dialog.children.find(node => node.id === "read-state-notice");
  assert.ok(notice); assert.equal(notice.hidden, false);
  f.ui.disconnected(); f.state.modal = false; f.ready(); f.ui.sync();
  assert.equal(f.retry.hidden, true, "Caught-up Ready reconciles uncertainty");
});

test("approval description remains typed and composes with read state without title parsing", () => {
  const chat = { button: new Node() };
  markApproval(chat, "Permission requested · Read");
  assert.equal(chat.button.getAttribute("aria-description"), "Permission requested · Read");
  assert.match(chat.button.title, /Ctrl\+Alt\+A/);
  markUnread(chat.button, true, "Marked unread");
  assert.equal(chat.button.getAttribute("aria-description"), "Permission requested · Read · Marked unread");
  markApproval(chat, null); assert.equal(chat.button.getAttribute("aria-description"), "Marked unread");
});

test("unavailable previously confirmed state offers Reconnect independently of dismissed notices", t => {
  const f = fixture(t); f.state.caughtUp = true; f.ready();
  f.ui.receive({ kind: "readStates", snapshot: { states: [{ kind: "unavailable", thread: "chat" }] } });
  f.ui.dismissNotice(); assert.equal(f.retry.hidden, false);
  assert.equal(f.chat.button.classList.contains("unread"), true);
  assert.match(f.chat.button.getAttribute("aria-description"), /unavailable/);
});

test("a menu keeps its captured operation and exact Read target, with stale chat identities rejected", () => {
  const first = { id: "first", button: new Node() }, next = { id: "next", button: new Node() };
  let current = first, revision = "old";
  const calls = [];
  const actions = chatReadActions(() => current, { state: () => ({ disabledReason: null }),
    mark: (...args) => calls.push(args), captureRead(ids) { const captured = revision; return { count: 1, run: () => calls.push([ids, captured]) }; } });
  const unread = actions.unreadAction(); assert.equal(unread.label, "Mark as unread");
  first.button.classes.add("unread"); unread.run(); assert.deepEqual(calls.pop(), ["first", "unread"]);
  const read = actions.unreadAction(); revision = "new"; read.run(); assert.deepEqual(calls.pop(), [["first"], "old"]);
  current = next; read.run(); unread.run(); assert.deepEqual(calls, []);
});

test("explicit Mark unread upgrades a result, refreshes a reminder, and cannot send through pending or unavailable state", t => {
  const f = fixture(t); f.state.caughtUp = true; f.ready("terminal", "result");
  const actions = chatReadActions(() => f.chat, f.ui);
  actions.markUnread(); assert.equal(f.commands[0].operation, "unread");
  actions.markUnread(); assert.equal(f.commands.length, 1, "Pending receipt owns the one write");
  f.ui.receive({ kind: "readStateResult", thread: "chat", request: f.commands[0].request, result: { kind: "saved" } });
  f.ready("terminal", "reminder"); actions.markUnread();
  assert.equal(f.commands.length, 2); assert.equal(f.commands[1].operation, "unread");
  f.ui.receive({ kind: "readStateResult", thread: "chat", request: f.commands[1].request, result: { kind: "saved" } });
  f.ui.receive({ kind: "readStates", snapshot: { states: [{ kind: "unavailable", thread: "chat" }] } });
  actions.markUnread(); assert.equal(f.commands.length, 2);
});
