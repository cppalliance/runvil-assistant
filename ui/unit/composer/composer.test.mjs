import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { composerActions } = await loadSource("composer/composer-actions.ts");
const { draftSnapshot } = await loadSource("chats/draft-storage.ts");
const { FollowUps } = await loadSource("composer/follow-ups.ts");
const { composerPresentation } = await loadSource("composer/composer-presentation.ts");
const { composer } = await loadSource("composer/composer.ts", {
  "./element": "./plain-composer.mjs", "./queue-view": "./plain-composer.mjs", "./prompt-recall": "./plain-composer.mjs",
  "./composer-expand": "./plain-composer.mjs",
  "./queued-edit": "./plain-composer.mjs",
  "./chat-instructions": "./plain-composer.mjs",
});

function draft(id, text) {
  return { id, text, model: "model", project: null, pinned: false, title: null, effort: null, maxTokens: null, maxToolCalls: null, chatInstructions: null, plugins: null };
}
function chat(id, text) {
  return { ...draft(id, text), hasTurns: false, queue: { editing: false, paused: "", references: [], messages: [] }, quotes: [] };
}

function draftHandoff(t, text) {
  for (const name of ["HTMLButtonElement", "HTMLTemplateElement", "HTMLElement"]) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value: class {} });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else delete globalThis[name]; });
  }
  const prompt = {
    value: text, selectionStart: 1, selectionEnd: 4, selectionDirection: "backward",
    setSelectionRange(start, end, direction = "none") {
      this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction;
    },
  };
  const ui = composer({}, prompt, {}, {});
  const range = () => [prompt.selectionStart, prompt.selectionEnd, prompt.selectionDirection];
  return { prompt, ui, range };
}

test("draft handoff consumes inactive ranges and captures each later live visit without taking focus", t => {
  const { prompt, ui, range } = draftHandoff(t, "Same draft");
  const a = chat("a", prompt.value), b = chat("b", prompt.value);
  ui.switchDraft(a, a);
  assert.deepEqual(range(), [1, 4, "backward"]);
  ui.switchDraft(a, b);
  assert.deepEqual(range(), [10, 10, "none"], "A new chat with identical text does not inherit the outgoing caret");
  prompt.setSelectionRange(2, 5, "forward");
  ui.switchDraft(b, a);
  assert.deepEqual(range(), [1, 4, "backward"]);
  prompt.setSelectionRange(6, 8, "forward");
  ui.switchDraft(a, b);
  assert.deepEqual(range(), [2, 5, "forward"]);
  ui.switchDraft(b, a);
  assert.deepEqual(range(), [6, 8, "forward"], "No previous inactive snapshot can override a later visit");
  assert.equal(a.text, "Same draft"); assert.equal(b.text, "Same draft");
});

test("draft ranges use object identity and exact text; background replacement needs no invalidation call", t => {
  const { prompt, ui, range } = draftHandoff(t, "First draft");
  const a = chat("a", prompt.value), b = chat("b", "Second draft");
  ui.switchDraft(a, b);
  a.text = "First draft";
  ui.switchDraft(b, a);
  assert.deepEqual(range(), [1, 4, "backward"], "Same-text background replacement preserves positions");
  ui.switchDraft(a, b);
  a.text = "Changed";
  ui.switchDraft(b, a);
  assert.equal(prompt.value, "Changed");
  assert.deepEqual(range(), [7, 7, "none"]);
  prompt.setSelectionRange(1, 3, "backward");
  ui.switchDraft(a, b);
  const replacement = chat(a.id, a.text);
  ui.switchDraft(b, replacement);
  assert.deepEqual(range(), [7, 7, "none"], "A replacement object never receives the previous object's range");
  prompt.setSelectionRange(1, 3, "backward");
  replacement.text = "Changed elsewhere";
  ui.switchDraft(replacement, b);
  ui.switchDraft(b, replacement);
  assert.deepEqual(range(), [17, 17, "none"], "A mismatched outgoing editor cannot snapshot another draft's text");
});

test("Send reasons explain the controlling block without changing image-only or Stop eligibility", () => {
  const active = chat("a", ""), workspace = { active, online: true };
  const state = (pending, block, effort = "") => composerActions(workspace, pending, block, "model", effort);
  assert.equal(state().sendReason, "Write a message or attach an image.");
  active.selection = { kind: "reading", files: [] };
  assert.equal(state().sendReason, "Wait for files to finish reading.");
  workspace.online = false;
  assert.equal(state().sendReason, "Reconnect to send this message.");
  assert.match(state(undefined, { kind: "deletion" }).sendReason, /Deletion is unconfirmed/);
  workspace.online = true;
  active.selection = { kind: "failed", files: [], message: "File too large." };
  assert.equal(state().sendReason, "File too large. Dismiss the error and attach the file again.");
  active.selection = { kind: "ready", files: [{ payload: { kind: "image" } }] };
  assert.equal(state().send, "send"); assert.equal(state().sendReason, "");
  assert.equal(state(undefined, undefined, "Choose supported effort.").sendReason, "Choose supported effort.");
  const pending = { chat: active, view: { activity: {} } };
  assert.equal(state(pending).send, "stop"); assert.equal(state(pending).sendReason, "");
  pending.stopping = true;
  assert.equal(state(pending).sendReason, "Stopping response…");
  workspace.online = false;
  assert.equal(state(pending).sendReason, "Reconnect to stop this response.");
  active.queue.editing = true;
  assert.equal(state().send, "hidden"); assert.equal(state().sendReason, "");
});

test("disabled Send transfers only existing focus and resolution never activates the newly enabled button", t => {
  class Node {
    hidden = false; dataset = {}; value = ""; placeholder = ""; textContent = "";
    style = {}; clientWidth = 500; children = []; attributes = new Map();
    classList = { contains: () => false, toggle() {} };
    setAttribute(key, value) { this.attributes.set(key, value); }
    removeAttribute(key) { this.attributes.delete(key); }
    append(node) { this.children.push(node); }
    contains(node) { return this === node || this.children.includes(node); }
    focus() { document.activeElement = this; }
    addEventListener() {}
    getBoundingClientRect() { return { width: 28, height: 20 }; }
  }
  const nodes = Object.fromEntries(["send", "queue", "send-description", "send-reason", "effort-notice", "attach", "composer-submit", "view"].map(id => [id, new Node()]));
  const host = new Node(), entry = new Node(), prompt = new Node(), other = new Node();
  prompt.closest = selector => selector === ".composer" ? host : entry;
  nodes["send-description"].children.push(nodes.send);
  const globals = {
    document: { activeElement: other, getElementById: id => nodes[id], createElement: () => new Node() },
    HTMLElement: Node, HTMLButtonElement: Node,
    getComputedStyle: () => ({ paddingLeft: "12", paddingRight: "12", columnGap: "5", lineHeight: "20" }),
    ResizeObserver: class { observe() {} }, MutationObserver: class { observe() {} },
  };
  for (const [key, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (before) Object.defineProperty(globalThis, key, before); else delete globalThis[key]; });
  }
  const sync = composerPresentation(prompt, () => "enter");
  const disabled = { running: false, escapeStops: false, problem: "", sendReason: "Wait for files to finish reading.", send: "disabled", queue: "hidden" };
  sync(disabled); assert.equal(document.activeElement, other);
  nodes.send.focus(); sync(disabled);
  assert.equal(document.activeElement, nodes["send-description"]);
  sync({ ...disabled, send: "send", sendReason: "" });
  assert.equal(document.activeElement, nodes["send-description"]);
  assert.equal(nodes["send-description"].tabIndex, -1);
  assert.equal(nodes.send.disabled, false);
  sync({ ...disabled, send: "hidden", sendReason: "" });
  assert.equal(document.activeElement, prompt);
});

test("retry restoration preserves newer plugin choices and retracts only its own complete draft", t => {
  for (const name of ["HTMLButtonElement", "HTMLTemplateElement", "HTMLElement"]) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value: class {} });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else delete globalThis[name]; });
  }
  const active = { ...chat("a", ""), queue: new FollowUps(), plugins: [] };
  const prompt = { value: "" };
  let cleared = 0;
  const ui = composer({ active }, prompt, {}, { clearAttachmentUndo() { cleared++; } });
  const turn = { chat: active, prompt: "Submitted", quotes: [], files: [], plugins: null };
  assert.equal(ui.restorePrompt(turn), false);
  assert.equal(cleared, 0, "A skipped restoration leaves the current draft's Undo alone");
  assert.equal(active.text, "");
  assert.deepEqual(active.plugins, []);
  active.plugins = null;
  assert.equal(ui.restorePrompt(turn), true);
  assert.equal(cleared, 1, "Automatic retry restoration expires Undo even with no selected files");
  turn.retryDraft = true;
  ui.retractRetryDraft(turn);
  assert.equal(cleared, 2, "Retracting the restored retry expires its draft's Undo");
  assert.equal(active.text, "");
  assert.equal(prompt.value, "");
  assert.equal(turn.retryDraft, undefined);
  turn.plugins = ["tool"];
  active.plugins = ["tool"];
  assert.equal(ui.restorePrompt(turn), true);
  assert.equal(cleared, 3);
  assert.notEqual(active.plugins, turn.plugins);
  active.plugins = [];
  turn.retryDraft = true;
  ui.retractRetryDraft(turn);
  assert.equal(active.text, "Submitted");
  assert.deepEqual(active.plugins, []);
  active.text = "New draft";
  assert.equal(ui.restorePrompt(turn), false);
  assert.equal(active.text, "New draft");
  assert.equal(cleared, 3, "Newer choices and draft text retain their own Undo");
});

test("plain recovery respects app edit blocks, active turns and newer contents without submitting", t => {
  for (const name of ["HTMLButtonElement", "HTMLTemplateElement", "HTMLElement"]) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value: class {} });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else delete globalThis[name]; });
  }
  const active = { ...chat("a", ""), hasTurns: true, queue: new FollowUps(), history: { reset() {} } };
  const workspace = { active, online: true }, controller = { all: [] };
  let writable = false, focused = 0, undo = 0;
  const prompt = { value: "", focus() { focused++; } };
  const ui = composer(workspace, prompt, controller, { canRestoreText: () => writable, clearAttachmentUndo() { undo++; } });
  assert.equal(ui.restorePlainText(active, "Saved"), false, "Archive and deletion blocks are authoritative");
  writable = true;
  controller.all.push({ chat: active });
  assert.equal(ui.restorePlainText(active, "Saved"), false);
  controller.all.length = 0;
  active.text = "Newer";
  assert.equal(ui.restorePlainText(active, "Saved"), false);
  active.text = "";
  active.quotes = ["private quote"];
  assert.equal(ui.restorePlainText(active, "Saved"), false);
  active.quotes = [];
  assert.equal(ui.restorePlainText(active, "Saved"), true);
  assert.equal(prompt.value, "Saved");
  assert.equal(focused, 0, "automatic restoration cannot steal focus");
  assert.equal(undo, 1);
  active.text = "";
  assert.equal(ui.restorePlainText(active, "Explicit new message", true), true);
  assert.equal(focused, 1);
});

test("draft persistence follows chat state and omits all private or already-sent input", () => {
  const first = chat("a", "One");
  const sent = { ...chat("b", "Never persist"), hasTurns: true };
  const empty = chat("c", "\t\u0085");
  const selected = { ...chat("d", "  Keep\n"), mcp: "local", selection: { files: ["private"] },
    instructions: { path: "private" }, quotes: ["private"] };
  const state = { chats: [first, sent, empty, selected], active: selected };
  const appearance = { pinnedProjects: ["project"], theme: "dark", sendKey: "enter", hidePinned: false, hideProjects: true };
  const snapshot = draftSnapshot(state, appearance, [], [], []);
  assert.deepEqual(snapshot, { items: [draft("a", "One"), draft("d", "  Keep\n")], appearance, chatSettings: [], idleDrafts: [], queuedDrafts: [], selected: 1 });
  state.active = sent;
  assert.equal(draftSnapshot(state, appearance, [], [], []).selected, null);
});

test("every route to Send, Queue, and Stop uses the current thread and approval", () => {
  const active = chat("a", "New text");
  const state = { active, online: true };
  const pending = { chat: active, view: { activity: {} } };
  const actions = () => composerActions(state, pending, undefined, "", "");
  assert.equal(actions().send, "stop");
  assert.equal(actions().queue, "add");
  assert.ok(actions().escapeStops);
  pending.view.activity.approval = {};
  assert.equal(actions().escapeStops, false);
  assert.equal(actions().send, "stop");
  active.text = "\u0085";
  assert.equal(actions().queue, "hidden");
  active.text = "More";
  pending.stopping = "requested";
  assert.equal(actions().send, "disabled");
  assert.equal(actions().queue, "hidden");
  state.active = chat("b", "Other chat");
  assert.equal(actions().running, false);
  assert.equal(actions().send, "send");
  assert.equal(actions().canShare, true);
  assert.equal(actions().canChoose, true);
});

test("saved references block queue consumption without disabling the current permission or Stop", () => {
  const active = chat("a", ""), state = { active, online: true };
  active.queue.references = [{}];
  const pending = { chat: active, view: { activity: { approval: {} } } };
  assert.equal(composerActions(state, undefined, undefined, "model", "").canResume, false);
  const running = composerActions(state, pending, undefined, "model", "");
  assert.equal(running.canSteer, false);
  assert.equal(running.send, "stop");
  assert.equal(running.writable, true);
});

test("a queued edit remains editable offline, but uncertain deletion locks every input", () => {
  const active = chat("a", "Edit");
  const state = { active, online: false };
  const actions = (deleting = false) => composerActions(state, undefined, deleting ? { kind: "deletion" } : undefined, "", "");
  active.queue.editing = true;
  assert.equal(actions().queue, "save");
  assert.equal(actions().send, "hidden");
  assert.equal(actions(true).queue, "disabled");
  active.queue.editing = false;
  state.online = true;
  for (const key of ["writable", "canShare", "canChoose", "canAttach", "canEdit", "canResume"]) {
    assert.equal(actions(true)[key], false, key);
    assert.equal(actions()[key], true, key);
  }
  assert.equal(actions(true).send, "disabled");
  assert.equal(actions().send, "send");
  active.model = "";
  assert.equal(actions().send, "choose");
  active.selection = { kind: "reading" };
  assert.equal(actions().send, "disabled");
  assert.equal(actions().canAttach, false);
});

test("explicit queued-edit cancellation restores the rich draft and surviving order without resubmitting a consumed message", t => {
  let editActions;
  const previousCapture = Object.getOwnPropertyDescriptor(globalThis, "captureQueuedEdit");
  Object.defineProperty(globalThis, "captureQueuedEdit", { configurable: true, value: actions => { editActions = actions; } });
  t.after(() => {
    if (previousCapture) Object.defineProperty(globalThis, "captureQueuedEdit", previousCapture);
    else delete globalThis.captureQueuedEdit;
  });
  for (const name of ["HTMLButtonElement", "HTMLTemplateElement", "HTMLElement"]) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value: class {} });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else delete globalThis[name]; });
  }
  const message = prompt => ({ prompt, files: [], quotes: [], plugins: null });
  for (const consumed of [false, true]) {
    const active = { ...chat("a", ""), queue: new FollowUps(), history: { reset() {} } };
    for (const text of ["Earlier", "Neighbor", "Original", "Later"]) active.queue.add(message(text));
    const [earlier, neighbor, original] = active.queue.messages;
    const saved = { ...message("Private draft"), files: [{ name: "private.txt" }], quotes: ["Private passage"],
      plugins: ["selected-plugin"], start: 2, end: 7, direction: "backward" };
    active.queue.beginEdit(original, saved);
    active.queue.remove(neighbor); active.queue.remove(earlier);
    if (consumed) active.queue.consume(original.id, original.prompt);
    active.text = "Changed edit"; active.selection = { kind: "reading", files: [] }; active.plugins = [];
    let refreshed = 0, cleared = 0;
    const prompt = { value: active.text, setCustomValidity() {}, focus() {},
      setSelectionRange(start, end, direction) { this.selection = [start, end, direction]; } };
    composer({ active }, prompt, { refreshFollowUps() { refreshed++; } }, {
      clearAttachmentUndo() { cleared++; }, actions: () => ({ writable: true }),
    });
    editActions.finish(active);
    assert.equal(prompt.value, saved.prompt); assert.equal(active.text, saved.prompt);
    assert.deepEqual(prompt.selection, [2, 7, "backward"]);
    assert.deepEqual(active.selection, { kind: "ready", files: saved.files });
    assert.equal(active.quotes, saved.quotes); assert.deepEqual(active.plugins, saved.plugins);
    assert.notEqual(active.plugins, saved.plugins);
    assert.deepEqual(active.queue.messages.map(row => row.prompt), consumed ? ["Later"] : ["Original", "Later"]);
    if (!consumed) assert.equal(active.queue.messages[0], original);
    assert.equal(active.queue.editing, false); assert.ok(active.queue.paused);
    assert.equal(refreshed, 1); assert.equal(cleared, 1);
  }
});
