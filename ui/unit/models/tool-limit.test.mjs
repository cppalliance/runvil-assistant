import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { toolLimit } = await loadSource("models/numeric-limit.ts");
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
    document: { getElementById: get, querySelector: () => get("tool-limit-dialog").open ? {} : null,
      replaceNode: (old, node) => { for (const [id, value] of ids) if (value === old) ids.set(id, node); },
      addEventListener: (name, action) => listeners.set(name, action) } })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => { if (prior) Object.defineProperty(globalThis, name, prior); else delete globalThis[name]; });
  }
  const chat = { id: "A", maxToolCalls: null, maxTokens: 1024, model: "model", effort: "high", plugins: ["tools"],
    text: "Rich draft", quotes: ["Quoted"], selection: { files: [{ name: "file" }] },
    queue: { editing: false, paused: true, rows: ["later"] }, mcp: "server", instructions: { text: "instructions" } };
  const state = { active: empty ? undefined : chat, chats: empty ? [] : [chat], project: null };
  let allowed = true, changes = 0, created = 0;
  const ui = toolLimit(state, { available: () => allowed, changed: () => changes++,
    ensureChat: () => { if (!state.active) { state.active = chat; state.chats.push(chat); created++; } return state.active; } });
  const panel = get("tool-limit-dialog"), defaults = get("tool-limit-default");
  const key = (key, fields = {}) => {
    const event = { key, target: get("tool-limit-input"), preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...fields };
    listeners.get("keydown")(event); return event;
  };
  return { chat, state, ui, get, panel, get input() { return get("tool-limit-input"); }, defaults, key,
    open: () => get("tool-limit").onclick(),
    enter(value) { defaults.checked = false; defaults.onchange(); const input = get("tool-limit-input"); input.value = value; input.oninput(); },
    apply: () => get("tool-limit-form").onsubmit({ preventDefault() {} }),
    cancel: () => get("tool-limit-cancel").onclick(),
    lock() { allowed = false; }, release: key => listeners.get("keyup")({ key }),
    get changes() { return changes; }, get created() { return created; } };
}

test("Apply changes only the cap, retaining rich draft identities and the other chat", t => {
  const f = fixture(t), before = { ...f.chat }, other = { maxToolCalls: null };
  f.state.chats.push(other); f.ui.sync();
  assert.equal(f.get("tool-limit-value").textContent, "Default (64)");
  f.open(); f.enter("4");
  assert.deepEqual(f.chat, before); assert.equal(f.changes, 0);
  f.apply(); f.ui.sync();
  assert.equal(f.panel.open, false); assert.equal(f.changes, 1);
  assert.deepEqual(f.chat, { ...before, maxToolCalls: 4 });
  for (const key of ["selection", "quotes", "queue", "instructions", "plugins"]) assert.equal(f.chat[key], before[key]);
  assert.equal(f.get("tool-limit-value").textContent, "4");
  assert.equal(other.maxToolCalls, null);
  f.open(); f.defaults.checked = true; f.defaults.onchange(); f.apply();
  assert.equal(f.chat.maxToolCalls, null);
});

test("Cancel and Escape retain actual settings and opening an empty composer creates nothing", t => {
  const f = fixture(t, true);
  f.open(); f.enter("2"); f.cancel();
  assert.equal(f.state.active, undefined); assert.equal(f.created, 0); assert.equal(f.changes, 0);
  f.open(); f.enter("8"); f.key("Escape");
  assert.equal(f.state.active, undefined); assert.equal(f.created, 0);
  f.open(); f.enter("1"); f.apply();
  assert.equal(f.created, 1); assert.equal(f.chat.maxToolCalls, 1);
});

test("invalid input stays editable; integer bounds are enforced before any setting changes", t => {
  const f = fixture(t); f.open();
  for (const value of ["", "0", "-1", "1.5", "1e3", "1,000", "NaN", "65", "9".repeat(400)]) {
    f.enter(value); f.apply();
    assert.equal(f.panel.open, true, value);
    assert.equal(f.chat.maxToolCalls, null); assert.equal(f.changes, 0);
    assert.equal(f.input.attrs.get("aria-invalid"), "true");
    assert.match(f.get("tool-limit-error").textContent, /whole number/);
  }
  f.enter(" 64 "); f.apply();
  assert.equal(f.chat.maxToolCalls, 64);
});

test("chat replacement, empty-composer project changes, running and queued editing reject stale Apply", t => {
  const f = fixture(t); f.open(); f.enter("4");
  f.state.active = { ...f.chat }; f.apply();
  assert.equal(f.panel.open, false); assert.equal(f.state.active.maxToolCalls, null); assert.equal(f.changes, 0);
  f.open(); f.enter("2"); f.state.active.queue.editing = true; f.ui.sync();
  assert.equal(f.panel.open, false); assert.equal(f.get("tool-limit").disabled, true);
  f.state.active.queue.editing = false; f.open(); f.lock(); f.apply();
  assert.equal(f.panel.open, false); assert.equal(f.changes, 0);
});

test("changing the empty composer project cancels its buffered choice", t => {
  const f = fixture(t, true); f.open(); f.enter("4"); f.state.project = "different"; f.apply();
  assert.equal(f.panel.open, false); assert.equal(f.created, 0); assert.equal(f.changes, 0);
});

test("an old close notification cannot invalidate a newly opened dialog", t => {
  const f = fixture(t); f.open(); f.enter("4"); f.cancel();
  f.open(); f.enter("2"); f.panel.listeners.get("close")(); f.apply();
  assert.equal(f.chat.maxToolCalls, 2); assert.equal(f.changes, 1);
});

test("IME and held Enter/Escape cannot apply, send, or stop after closing", t => {
  const f = fixture(t); f.open(); f.enter("4");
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
  const draft = { id: "new", text: "Unsent", hasTurns: false, maxToolCalls: 4, model: "model", effort: null,
    title: null, project: null, pinned: false, plugins: null };
  const empty = { ...draft, id: "empty", text: "", maxToolCalls: 2 };
  const started = { ...draft, id: "started", hasTurns: true, maxToolCalls: 8 };
  const saved = draftSnapshot({ active: draft, chats: [draft, empty, started] }, {}, [], [], []);
  assert.equal(saved.items.length, 1); assert.equal(saved.items[0].maxToolCalls, 4);
});

test("recovery accepts explicit/default caps, defaults omitted caps and rejects invalid values", () => {
  const input = { thread: crypto.randomUUID(), id: crypto.randomUUID(), project: null, model: "model", effort: null,
    plugins: null, mcp: null, instructions: null, maxTokens: 1024, prompt: "Recover", quotes: [], files: [] };
  const decode = maxToolCalls => restoredTurn.safeParse({ input: { ...input, maxToolCalls }, followUp: "", queue: [], steering: null, elapsedMs: 0 });
  assert.equal(decode(undefined).data.input.maxToolCalls, null);
  for (const value of [null, 1, 4, 64]) assert.equal(decode(value).data.input.maxToolCalls, value);
  for (const value of [0, -1, 1.5, 65, "4"]) assert.equal(decode(value).success, false);
});


test("model changes preserve the applied tool cap and generated-token choice", t => {
  const f = fixture(t); f.open(); f.enter("4"); f.apply();
  f.chat.model = "another/model"; f.ui.sync();
  assert.equal(f.chat.maxToolCalls, 4); assert.equal(f.chat.maxTokens, 1024);
  assert.equal(f.get("tool-limit-value").textContent, "4");
  assert.equal(f.get("tool-limit-default-label").textContent, "Default — 64 calls");
  assert.equal(f.get("tool-limit-range").textContent, "Whole number from 1 to 64.");
});
