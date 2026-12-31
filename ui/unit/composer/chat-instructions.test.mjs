import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { chatInstructions, capturedChatInstructions } = await loadSource("composer/chat-instructions.ts");
const { chatSettings } = await loadSource("chats/chat-settings.ts");
const { draftSnapshot, draftStorage } = await loadSource("chats/draft-storage.ts", { "./element": "./plain-composer.mjs" });
const { buildTurnInput } = await loadSource("composer/follow-up-sync.ts");
const { restoredTurn } = await loadSource("turns/turn-recovery.ts");
const { chatHistory } = await loadSource("chats/chat-history.ts", {
  "./pending-turn": "./history-view.mjs", "./attachment": "./history-view.mjs",
});
class Node {
  value = ""; textContent = ""; open = false; attrs = new Map(); listeners = new Map(); children = [];
  setAttribute(name, value) { this.attrs.set(name, value); }
  removeAttribute(name) { this.attrs.delete(name); }
  addEventListener(name, action) { this.listeners.set(name, action); }
  focus() { document.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; this.listeners.get("close")?.(); }
  cloneNode() { const node = new Node(); node.attrs = new Map(this.attrs); return node; }
  replaceWith(node) { document.replaceNode(this, node); }
  append(...nodes) { this.children.push(...nodes); }
}
function fixture(t, empty = false) {
  const ids = new Map(), listeners = new Map();
  const get = id => { if (!ids.has(id)) ids.set(id, new Node()); return ids.get(id); };
  for (const [name, value] of Object.entries({ HTMLElement: Node, HTMLButtonElement: Node, HTMLTextAreaElement: Node,
    HTMLDialogElement: Node, HTMLFormElement: Node,
    document: { getElementById: get, querySelector: () => get("chat-instructions-dialog").open ? {} : null,
      createElement: () => new Node(),
      replaceNode: (old, node) => { for (const [id, value] of ids) if (value === old) ids.set(id, node); },
      addEventListener: (name, action) => listeners.set(name, action) } })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => { if (prior) Object.defineProperty(globalThis, name, prior); else delete globalThis[name]; });
  }
  const chat = { id: "A", chatInstructions: null, maxToolCalls: 4, maxTokens: 1024, model: "model", effort: "high",
    plugins: ["tools"], text: "Rich draft", quotes: ["Quoted"], selection: { files: [{ name: "file" }] },
    queue: { editing: false, paused: true, rows: ["later"] }, mcp: "server", instructions: { text: "project guidance" } };
  const state = { active: empty ? undefined : chat, chats: empty ? [] : [chat], project: null, online: true };
  let allowed = true, changes = 0, created = 0;
  const ui = chatInstructions(state, { available: () => allowed, changed: () => changes++,
    ensureChat: () => { if (!state.active) { state.active = chat; state.chats.push(chat); created++; } return state.active; } });
  const panel = get("chat-instructions-dialog");
  const key = (key, fields = {}) => {
    const event = { key, target: get("chat-instructions-input"), preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...fields };
    listeners.get("keydown")(event); return event;
  };
  return { chat, state, ui, get, panel, key, get input() { return get("chat-instructions-input"); },
    open: () => get("chat-instructions").onclick(),
    enter(value) { const input = get("chat-instructions-input"); input.value = value; input.oninput(); },
    apply: () => get("chat-instructions-form").onsubmit({ preventDefault() {} }),
    cancel: () => get("chat-instructions-cancel").onclick(), clear: () => get("chat-instructions-clear").onclick(),
    lock() { allowed = false; }, release: key => listeners.get("keyup")({ key }),
    get changes() { return changes; }, get created() { return created; } };
}

test("Apply changes only future guidance and retains rich draft identities and other chats", t => {
  const f = fixture(t), before = { ...f.chat }, other = { chatInstructions: "Other" };
  f.state.chats.push(other); f.ui.sync();
  assert.equal(f.get("chat-instructions-value").textContent, "None");
  f.open(); f.enter("  Concise\nInclude verification.  ");
  assert.deepEqual(f.chat, before); assert.equal(f.changes, 0);
  const oldInput = f.input; f.apply(); f.ui.sync();
  assert.equal(f.panel.open, false); assert.equal(f.changes, 1);
  assert.notEqual(f.input, oldInput, "retire the temporary native editing host");
  assert.deepEqual(f.chat, { ...before, chatInstructions: "  Concise\nInclude verification.  " });
  for (const key of ["selection", "quotes", "queue", "instructions", "plugins"]) assert.equal(f.chat[key], before[key]);
  assert.equal(f.get("chat-instructions-value").textContent, "Set");
  assert.equal(other.chatInstructions, "Other");
  f.open(); assert.equal(f.input.value, f.chat.chatInstructions);
});

test("Cancel, Escape and buffered Clear preserve the applied preference and rich draft", t => {
  const f = fixture(t); f.chat.chatInstructions = "Applied";
  const before = { ...f.chat };
  f.open(); f.enter("Discard"); f.cancel(); assert.deepEqual(f.chat, before);
  f.open(); f.clear(); assert.equal(f.input.value, ""); assert.deepEqual(f.chat, before);
  f.key("Escape"); assert.deepEqual(f.chat, before); assert.equal(f.changes, 0);
  f.open(); f.clear(); f.apply(); assert.equal(f.chat.chatInstructions, null);
  assert.deepEqual(f.chat, { ...before, chatInstructions: null });
});

test("an instruction-only chat is created on Apply, while empty Apply and cancellation create nothing", t => {
  const f = fixture(t, true);
  f.open(); f.enter("Discard"); f.cancel(); assert.equal(f.created, 0);
  f.open(); f.apply(); assert.equal(f.created, 0);
  f.open(); f.enter("First instruction"); f.apply();
  assert.equal(f.created, 1); assert.equal(f.chat.chatInstructions, "First instruction");
});

test("UTF-8 limit rejects oversized edits without changing current preference, and permits correction", t => {
  const f = fixture(t); f.chat.chatInstructions = "Applied"; f.open();
  for (const value of ["a".repeat(65537), "🦊".repeat(16385), " ".repeat(65537)]) {
    f.enter(value); f.apply();
    assert.equal(f.panel.open, true); assert.equal(f.chat.chatInstructions, "Applied");
    assert.equal(f.input.attrs.get("aria-invalid"), "true"); assert.equal(f.changes, 0);
  }
  const accepted = "🦊".repeat(16384); f.enter(accepted); f.apply();
  assert.equal(f.chat.chatInstructions, accepted);
  f.open(); f.enter(" \t\n\u0085\u2003 "); f.apply(); assert.equal(f.chat.chatInstructions, null);
});

test("reconnect retains dialog buffer and rich draft, while chat/project changes invalidate it", t => {
  const f = fixture(t); f.chat.chatInstructions = "Applied"; f.open(); f.enter("Buffered");
  const before = { ...f.chat };
  f.state.online = false; f.ui.sync();
  assert.equal(f.panel.open, true); assert.equal(f.input.value, "Buffered"); assert.deepEqual(f.chat, before);
  f.state.online = true; f.ui.sync(); assert.equal(f.input.value, "Buffered"); f.apply();
  assert.equal(f.chat.chatInstructions, "Buffered");
  f.open(); f.enter("Wrong chat"); f.state.active = { ...f.chat }; f.apply();
  assert.equal(f.panel.open, false); assert.equal(f.state.active.chatInstructions, "Buffered");
  f.open(); f.enter("Wrong project"); f.state.project = "different"; f.ui.sync();
  assert.equal(f.panel.open, false); assert.equal(f.changes, 1);
});

test("an empty-composer project change and archive/deletion lock discard buffered edits", t => {
  const f = fixture(t, true); f.open(); f.enter("Wrong project"); f.state.project = "different"; f.apply();
  assert.equal(f.created, 0); assert.equal(f.panel.open, false);
  f.open(); f.enter("Locked"); f.lock(); f.ui.sync();
  assert.equal(f.panel.open, false); assert.equal(f.get("chat-instructions").disabled, true);
});

test("Enter edits multiline instructions; IME and held closing keys cannot send or stop", t => {
  const f = fixture(t); f.open(); f.enter("Line one");
  const newline = f.key("Enter"); assert.equal(newline.stopped, true); assert.equal(newline.prevented, undefined);
  assert.equal(f.panel.open, true); assert.equal(f.changes, 0);
  f.panel.listeners.get("compositionstart")(); f.key("Escape"); f.apply();
  assert.equal(f.panel.open, true); assert.equal(f.changes, 0);
  f.panel.listeners.get("compositionend")();
  f.key("Enter", { target: f.get("chat-instructions-apply") });
  assert.equal(f.panel.open, false); assert.equal(f.changes, 1);
  assert.equal(f.key("Enter", { repeat: true }).stopped, true);
  f.release("Enter"); assert.equal(f.key("Enter").stopped, undefined);
  f.open(); f.key("Escape"); assert.equal(f.panel.open, false);
  assert.equal(f.key("Escape", { repeat: true }).stopped, true);
});

test("a delayed close event does not discard a newly opened editor", t => {
  const f = fixture(t); f.open(); f.cancel(); f.open(); f.enter("New buffer");
  f.panel.listeners.get("close")(); f.apply(); assert.equal(f.chat.chatInstructions, "New buffer");
});

test("captured disclosure is exact plain text, read-only, independent and absent for no capture", t => {
  fixture(t);
  const text = "  <script>literal</script>\n🦊  ", details = capturedChatInstructions(text);
  assert.equal(details.children[0].textContent, "Chat instructions for this turn");
  assert.equal(details.children[1].textContent, text);
  assert.equal(details.children.length, 2);
  assert.equal(capturedChatInstructions(null), undefined);
  assert.equal(capturedChatInstructions(undefined), undefined);
});

test("instruction-only new drafts persist; starting transfers only current preference to chat settings", () => {
  const chat = { id: "a", text: "", model: "model", title: null, pinned: false, hasTurns: false,
    chatInstructions: "Current guidance", selection: { files: ["Private file"] }, quotes: ["Private quote"] };
  const state = { chats: [chat], active: chat }, settings = chatSettings(() => state.chats);
  let saved = draftSnapshot(state, {}, settings.snapshot(), [], []);
  assert.equal(saved.items.length, 1); assert.equal(saved.selected, 0);
  assert.equal(saved.items[0].chatInstructions, "Current guidance");
  assert.doesNotMatch(JSON.stringify(saved), /Private/);
  chat.hasTurns = true;
  saved = draftSnapshot(state, {}, settings.snapshot(), [], []);
  assert.deepEqual(saved.items, []);
  assert.deepEqual(saved.chatSettings, [{ id: "a", title: null, pinned: false, chatInstructions: "Current guidance" }]);
  chat.chatInstructions = null;
  assert.deepEqual(settings.snapshot(), []);
});

test("save failure, stale Ready and writer handoff retain a local clear for explicit save retry", t => {
  fixture(t);
  const chat = { id: "a", title: null, pinned: false, hasTurns: true, text: "Rich draft", chatInstructions: "Saved" };
  const state = { chats: [chat], active: chat, online: true, project: null };
  const settings = chatSettings(() => state.chats), commands = [];
  const list = { appearance: () => ({}), chatSettings: settings.snapshot, hasProject: () => false,
    restore(drafts) { settings.restore(drafts.chatSettings); } };
  const storage = draftStorage(state, list, command => { commands.push(command); return true; }, () => {},
    { snapshot: () => [], warning: () => "" }, { snapshot: () => ({ kind: "saveable", queues: [] }) });
  const ready = { items: [], selected: null, appearance: {}, chatSettings: [
    { id: "a", title: null, pinned: false, chatInstructions: "Saved" },
  ], idleDrafts: [], queuedDrafts: [] };
  storage.restore(ready, false);
  storage.report(true); chat.chatInstructions = null;
  state.online = false; storage.remember();
  assert.match(storage.status(), /Reconnect/);
  state.online = true; storage.restore(null, true);
  assert.match(storage.status(), /Storage unavailable/);
  storage.restore(ready, true); storage.remember();
  assert.equal(chat.chatInstructions, null); assert.equal(chat.text, "Rich draft");
  assert.deepEqual(commands.at(-1).drafts.chatSettings, []);
  assert.equal(commands.every(command => command.kind === "remember"), true);
  assert.match(storage.status(), /not saved/);
  storage.report(false); assert.equal(storage.status(), "");
  const restarted = chatSettings(() => []); restarted.restore(commands.at(-1).drafts.chatSettings);
  assert.equal(restarted.apply({ id: "a", chatInstructions: null }).chatInstructions, null);
});

test("each explicit or queued start captures current guidance independently", () => {
  const chat = { id: "chat", chatInstructions: "First", effort: null, maxTokens: null, maxToolCalls: null,
    mcp: "server", instructions: { text: "project" } };
  const message = { prompt: "Prompt", quotes: [], files: [], plugins: null };
  const first = buildTurnInput(chat, { message, fromQueue: false }, "first", "model");
  chat.chatInstructions = "Later";
  const queued = buildTurnInput(chat, { message, fromQueue: true }, "queued", "model");
  assert.equal(first.chatInstructions, "First"); assert.equal(queued.chatInstructions, "Later");
  assert.equal(queued.instructions, null);
  chat.chatInstructions = null;
  assert.equal(buildTurnInput(chat, { message, fromQueue: false }, "fresh", "model").chatInstructions, null);
  assert.equal(first.chatInstructions, "First"); assert.equal(queued.chatInstructions, "Later");
});

test("cold and failed history retain their capture without resurrecting it as current guidance", () => {
  const workspace = { chats: [], active: undefined };
  const history = chatHistory(workspace, draft => {
    const chat = { ...draft, rendered: [], history: { record() {} }, queue: {} };
    workspace.chats.push(chat); return chat;
  }, () => {}, () => {}, () => {});
  const input = { thread: "a", id: "old", prompt: "Old prompt", chatInstructions: "Historical only",
    project: null, model: "model", effort: null, maxTokens: null, maxToolCalls: null, plugins: null, files: [], quotes: [] };
  history.append({ input, elapsedMs: 0, events: [{ kind: "failed", message: "Failed" }] });
  const chat = workspace.chats[0];
  assert.equal(chat.chatInstructions, null); assert.equal(chat.rendered[0].input.chatInstructions, "Historical only");
  chat.chatInstructions = "Local";
  history.append({ input: { ...input, id: "next" }, elapsedMs: 0, events: [] });
  assert.equal(chat.chatInstructions, "Local");
});

test("recovery accepts absent/null captures as none and validates exact bounded text", () => {
  const input = { thread: crypto.randomUUID(), id: crypto.randomUUID(), project: null, model: "model", effort: null,
    maxTokens: null, maxToolCalls: null, plugins: null, mcp: null, instructions: null, prompt: "Prompt", quotes: [], files: [] };
  const decode = chatInstructions => restoredTurn.safeParse({ input: { ...input, chatInstructions },
    followUp: "", queue: [], steering: null, elapsedMs: 0 });
  for (const value of [undefined, null]) assert.equal(decode(value).data.input.chatInstructions, null);
  const text = " 🦊\n "; assert.equal(decode(text).data.input.chatInstructions, text);
  for (const value of [42, "", " \u0085", "🦊".repeat(16385)]) assert.equal(decode(value).success, false);
});
