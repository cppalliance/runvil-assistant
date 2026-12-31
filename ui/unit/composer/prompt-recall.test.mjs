import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { PromptHistory } = await loadSource("composer/prompt-history.ts");
const { promptRecall } = await loadSource("composer/prompt-recall.ts");
class Nodes extends Array { item(index) { return this[index] ?? null; } }
class Node {
  children = new Nodes(); listeners = new Map(); attrs = new Map(); value = "";
  selectionStart = 0; selectionEnd = 0; selectionDirection = "none";
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Nodes(...nodes); }
  setAttribute(name, value) { this.attrs.set(name, value); }
  removeAttribute(name) { this.attrs.delete(name); }
  focus() { document.activeElement = this; }
  scrollIntoView() {}
  select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
  setSelectionRange(start, end, direction = "none") { Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction }); }
  setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); this.setSelectionRange(start + text.length, start + text.length); }
  addEventListener(type, run) { const listeners = this.listeners.get(type) ?? []; listeners.push(run); this.listeners.set(type, listeners); }
  event(type, fields = {}) {
    const event = { key: "", prevented: false, stopped: false, preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, stopPropagation() {}, ...fields };
    for (const run of this.listeners.get(type) ?? []) { run(event); if (event.stopped) return event; }
    this["on" + type]?.(event); return event;
  }
  dispatchEvent(event) { this.event(event.type); return true; }
  showPopover() { this.open = true; }
  hidePopover() { this.event("beforetoggle", { newState: "closed" }); this.open = false; }
  matches() { return !!this.open; }
}

function setup(t) {
  for (const name of ["HTMLElement", "HTMLButtonElement", "HTMLInputElement", "document"]) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: Node });
    t.after(() => { if (prior) Object.defineProperty(globalThis, name, prior); else delete globalThis[name]; });
  }
  const nodes = Object.fromEntries(["recall-prompt", "prompt-recall", "prompt-recall-query", "prompt-recall-results", "prompt-recall-empty", "close-prompt-recall"].map(id => [id, new Node()]));
  globalThis.document = Object.assign(new Node(), {
    createElement: () => new Node(), getElementById: id => nodes[id], querySelector: () => null, execCommand: () => false,
  });
  const chat = { history: new PromptHistory(), queue: { editing: false }, quotes: ["keep quote"], selection: { files: ["keep image"] } };
  const state = { chat, writable: true };
  const prompt = new Node(); prompt.value = "Untouched draft"; prompt.setSelectionRange(2, 6, "backward");
  let inputs = 0;
  prompt.oninput = () => { inputs++; };
  const ui = promptRecall(prompt, () => state.chat, () => state.writable);
  const panel = nodes["prompt-recall"], query = nodes["prompt-recall-query"];
  const key = (target, fields) => {
    let event = document.event("keydown", fields);
    if (event.stopped) return event;
    if (target === query) {
      event = panel.event("keydown", fields);
      if (!event.stopped && !event.prevented) query.onkeydown?.(event);
      return event;
    }
    return target.event("keydown", fields);
  };
  const open = () => key(prompt, { key: "r", code: "KeyR", ctrlKey: true });
  return { nodes, state, chat, prompt, panel, query, ui, key, open, inputs: () => inputs };
}

test("search snapshots are unique newest first, bounded, and do not move Up/Down recall", () => {
  const history = new PromptHistory();
  for (let i = 0; i < 21; i++) history.record("Prompt " + i);
  history.record("Prompt 19");
  const snapshot = history.recent();
  assert.deepEqual(snapshot.slice(0, 3), ["Prompt 19", "Prompt 20", "Prompt 18"]);
  assert.equal(snapshot.length, 19);
  assert.ok(!snapshot.includes("Prompt 1"));
  assert.equal(history.step("", true), "Prompt 19");
  snapshot.length = 0;
  assert.equal(history.step("Prompt 19", true), "Prompt 20");
  assert.equal(history.recent().length, 19);
});

test("search and cancellation preserve draft and caret; choosing replaces text only without repeat submission", t => {
  const { nodes, chat, prompt, panel, query, ui, key, open, inputs } = setup(t);
  chat.history.record("Earlier plan"); chat.history.record("Review details\nsecond line");
  ui.sync(); assert.equal(nodes["recall-prompt"].disabled, false);
  open(); assert.equal(panel.open, true);
  assert.equal(key(query, { key: "r", code: "KeyR", ctrlKey: true, repeat: true }).prevented, true);
  query.value = "PLAN"; query.oninput();
  assert.equal(nodes["prompt-recall-results"].children.length, 1);
  assert.equal(prompt.value, "Untouched draft");
  key(query, { key: "Escape" });
  assert.equal(panel.open, false);
  assert.deepEqual([prompt.selectionStart, prompt.selectionEnd, prompt.selectionDirection], [2, 6, "backward"]);
  assert.equal(inputs(), 0);
  open(); query.value = "second line"; query.oninput();
  key(query, { key: "Enter" });
  assert.equal(panel.open, false);
  assert.equal(prompt.value, "Review details\nsecond line");
  assert.equal(inputs(), 1);
  assert.deepEqual(chat.selection.files, ["keep image"]); assert.deepEqual(chat.quotes, ["keep quote"]);
  assert.equal(key(prompt, { key: "Enter", repeat: true }).prevented, true);
  document.event("keyup", { key: "Enter" });
  assert.equal(key(prompt, { key: "Enter" }).prevented, false);
});

test("IME, queue edits, missing history and stale chat/draft contexts cannot replace another draft", t => {
  const { nodes, state, chat, prompt, panel, query, ui, key, open, inputs } = setup(t);
  ui.sync(); assert.equal(nodes["recall-prompt"].disabled, true);
  open(); assert.equal(nodes["prompt-recall-empty"].textContent, "No sent prompts in this chat yet");
  key(query, { key: "Enter" }); assert.equal(panel.open, true); assert.equal(inputs(), 0);
  key(query, { key: "Escape" });
  chat.history.record("Previous prompt");
  open(); query.event("compositionstart");
  assert.equal(key(query, { key: "Enter" }).prevented, true);
  assert.equal(key(query, { key: "Escape" }).prevented, true);
  assert.equal(panel.open, true); assert.equal(inputs(), 0);
  query.event("compositionend");
  const staleChoice = nodes["prompt-recall-results"].children[0].onclick;
  state.chat = { ...chat, history: new PromptHistory() }; ui.sync();
  assert.equal(panel.open, false); staleChoice(); assert.equal(inputs(), 0);
  state.chat = chat; open(); prompt.value = "Recovered draft"; ui.sync();
  assert.equal(panel.open, false); assert.equal(prompt.value, "Recovered draft");
  chat.queue.editing = true; ui.sync(); open(); assert.equal(panel.open, false);
  chat.queue.editing = false; state.writable = false; ui.sync(); open(); assert.equal(panel.open, false);
  assert.equal(nodes["recall-prompt"].disabled, true);
});
