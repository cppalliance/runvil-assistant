import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { generationLimit } = await loadSource("models/generation-limit.ts");
const { draftSnapshot } = await loadSource("chats/draft-storage.ts");
const { restoredTurn } = await loadSource("turns/turn-recovery.ts");
class Node {
  value = ""; textContent = ""; checked = false; open = false; attrs = new Map(); listeners = new Map();
  setAttribute(name, value) { this.attrs.set(name, value); }
  removeAttribute(name) { this.attrs.delete(name); }
  addEventListener(name, action) { this.listeners.set(name, action); }
  focus() { document.activeElement = this; }
  select() { this.selected = true; }
  showModal() { this.open = true; }
  close() { this.open = false; this.listeners.get("close")?.(); }
  cloneNode() { const node = new Node(); node.attrs = new Map(this.attrs); return node; }
  replaceWith(node) { document.replaceNode(this, node); }
}
function fixture(t, empty = false) {
  const ids = new Map(), listeners = new Map();
  const get = id => { if (!ids.has(id)) ids.set(id, new Node()); return ids.get(id); };
  for (const [name, value] of Object.entries({ HTMLElement: Node, HTMLButtonElement: Node, HTMLInputElement: Node,
    HTMLDialogElement: Node, HTMLFormElement: Node,
    document: { getElementById: get, querySelector: () => get("generation-limit-dialog").open ? {} : null,
      replaceNode: (old, node) => { for (const [id, value] of ids) if (value === old) ids.set(id, node); },
      addEventListener: (name, action) => listeners.set(name, action) } })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => { if (prior) Object.defineProperty(globalThis, name, prior); else delete globalThis[name]; });
  }
  const chat = { id: "A", maxTokens: null, model: "model", effort: "high", plugins: ["tools"],
    text: "Rich draft", quotes: ["Quoted"], selection: { files: [{ name: "file" }] },
    queue: { editing: false, paused: true, rows: ["later"] }, mcp: "server", instructions: { text: "instructions" } };
  const state = { active: empty ? undefined : chat, chats: empty ? [] : [chat], project: null };
  let allowed = true, changes = 0, created = 0;
  const ui = generationLimit(state, { available: () => allowed, changed: () => changes++,
    ensureChat: () => { if (!state.active) { state.active = chat; state.chats.push(chat); created++; } return state.active; } });
  const panel = get("generation-limit-dialog"), defaults = get("generation-limit-default");
  const key = (key, fields = {}) => {
    const event = { key, target: get("generation-limit-input"), preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...fields };
    listeners.get("keydown")(event); return event;
  };
  return { chat, state, ui, get, panel, get input() { return get("generation-limit-input"); }, defaults, key,
    open: () => get("generation-limit").onclick(),
    enter(value) { defaults.checked = false; defaults.onchange(); const input = get("generation-limit-input"); input.value = value; input.oninput(); },
    apply: () => get("generation-limit-form").onsubmit({ preventDefault() {} }),
    cancel: () => get("generation-limit-cancel").onclick(),
    lock() { allowed = false; }, release: key => listeners.get("keyup")({ key }),
    get changes() { return changes; }, get created() { return created; } };
}

test("Apply changes only the cap, retaining rich draft identities and the other chat", t => {
  const f = fixture(t), before = { ...f.chat }, other = { maxTokens: null };
  f.state.chats.push(other); f.ui.sync();
  assert.equal(f.get("generation-limit-value").textContent, "Default");
  f.open(); f.enter("1024");
  assert.deepEqual(f.chat, before); assert.equal(f.changes, 0);
  f.apply(); f.ui.sync();
  assert.equal(f.panel.open, false); assert.equal(f.changes, 1);
  assert.deepEqual(f.chat, { ...before, maxTokens: 1024 });
  for (const key of ["selection", "quotes", "queue", "instructions", "plugins"]) assert.equal(f.chat[key], before[key]);
  assert.equal(f.get("generation-limit-value").textContent, "1024");
  assert.equal(other.maxTokens, null);
  f.open(); f.defaults.checked = true; f.defaults.onchange(); f.apply();
  assert.equal(f.chat.maxTokens, null);
});

test("Cancel and Escape retain actual settings and opening an empty composer creates nothing", t => {
  const f = fixture(t, true);
  f.open(); f.enter("2048"); f.cancel();
  assert.equal(f.state.active, undefined); assert.equal(f.created, 0); assert.equal(f.changes, 0);
  f.open(); f.enter("4096"); f.key("Escape");
  assert.equal(f.state.active, undefined); assert.equal(f.created, 0);
  f.open(); f.enter("1"); f.apply();
  assert.equal(f.created, 1); assert.equal(f.chat.maxTokens, 1);
});

test("invalid input stays editable; integer bounds are enforced before any setting changes", t => {
  const f = fixture(t); f.open();
  for (const value of ["", "0", "-1", "1.5", "1e3", "1,000", "NaN", "4294967296", "9".repeat(400)]) {
    f.enter(value); f.apply();
    assert.equal(f.panel.open, true, value);
    assert.equal(f.chat.maxTokens, null); assert.equal(f.changes, 0);
    assert.equal(f.input.attrs.get("aria-invalid"), "true");
    assert.match(f.get("generation-limit-error").textContent, /whole number/);
  }
  f.enter(" 4294967295 "); f.apply();
  assert.equal(f.chat.maxTokens, 4294967295);
});

test("chat replacement, empty-composer project changes, running and queued editing reject stale Apply", t => {
  const f = fixture(t); f.open(); f.enter("1024");
  f.state.active = { ...f.chat }; f.apply();
  assert.equal(f.panel.open, false); assert.equal(f.state.active.maxTokens, null); assert.equal(f.changes, 0);
  f.open(); f.enter("2048"); f.state.active.queue.editing = true; f.ui.sync();
  assert.equal(f.panel.open, false); assert.equal(f.get("generation-limit").disabled, true);
  f.state.active.queue.editing = false; f.open(); f.lock(); f.apply();
  assert.equal(f.panel.open, false); assert.equal(f.changes, 0);
});

test("changing the empty composer project cancels its buffered choice", t => {
  const f = fixture(t, true); f.open(); f.enter("1024"); f.state.project = "different"; f.apply();
  assert.equal(f.panel.open, false); assert.equal(f.created, 0); assert.equal(f.changes, 0);
});

test("an old close notification cannot invalidate a newly opened dialog", t => {
  const f = fixture(t); f.open(); f.enter("1024"); f.cancel();
  f.open(); f.enter("2048"); f.panel.listeners.get("close")(); f.apply();
  assert.equal(f.chat.maxTokens, 2048); assert.equal(f.changes, 1);
});

test("IME and held Enter/Escape cannot apply, send, or stop after closing", t => {
  const f = fixture(t); f.open(); f.enter("1024");
  f.panel.listeners.get("compositionstart")();
  f.key("Enter"); f.key("Escape"); assert.equal(f.panel.open, true); assert.equal(f.changes, 0);
  f.panel.listeners.get("compositionend")();
  f.key("Enter", { isComposing: true }); assert.equal(f.changes, 0);
  f.key("Enter"); assert.equal(f.changes, 1); assert.equal(f.panel.open, false);
  assert.equal(f.key("Enter", { repeat: true }).stopped, true);
  f.release("Enter"); assert.equal(f.key("Enter").stopped, undefined);
  f.open(); f.key("Escape"); assert.equal(f.panel.open, false);
  assert.equal(f.key("Escape", { repeat: true }).stopped, true);
});

test("draft cap saving follows existing text-only new-chat eligibility", () => {
  const draft = { id: "new", text: "Unsent", hasTurns: false, maxTokens: 1024, model: "model", effort: null,
    title: null, project: null, pinned: false, plugins: null };
  const empty = { ...draft, id: "empty", text: "", maxTokens: 2048 };
  const started = { ...draft, id: "started", hasTurns: true, maxTokens: 4096 };
  const saved = draftSnapshot({ active: draft, chats: [draft, empty, started] }, {}, [], [], []);
  assert.equal(saved.items.length, 1); assert.equal(saved.items[0].maxTokens, 1024);
});

test("recovery accepts explicit/default caps and rejects invalid or absent wire fields", () => {
  const input = { thread: crypto.randomUUID(), id: crypto.randomUUID(), project: null, model: "model", effort: null,
    plugins: null, mcp: null, instructions: null, prompt: "Recover", quotes: [], files: [] };
  const decode = maxTokens => restoredTurn.safeParse({ input: { ...input, maxTokens }, followUp: "", queue: [], steering: null, elapsedMs: 0 });
  for (const value of [null, 1, 1024, 4294967295]) assert.equal(decode(value).data.input.maxTokens, value);
  for (const value of [undefined, 0, -1, 1.5, 4294967296, "1024"]) assert.equal(decode(value).success, false);
});
