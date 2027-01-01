import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { composerExpand } = await loadSource("composer/composer-expand.ts");
class Key {
  key = ""; code = ""; repeat = false; defaultPrevented = false;
  constructor(values) { Object.assign(this, values); }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}
class Node {
  attrs = new Map(); listeners = new Map(); classes = new Set();
  classList = { toggle: (name, active) => active ? this.classes.add(name) : this.classes.delete(name) };
  setAttribute(name, value) { this.attrs.set(name, value); }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  append() {}
  focus() { document.activeElement = this; }
  createValueRange() {}
}
class Select extends Node {}
function fixture(t) {
  for (const [name, value] of Object.entries({ HTMLElement: Node, HTMLButtonElement: Node, HTMLInputElement: Node,
    HTMLDialogElement: Node, HTMLSelectElement: Select, KeyboardEvent: Key })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => { if (prior) Object.defineProperty(globalThis, name, prior); else delete globalThis[name]; });
  }
  const view = new Node(), button = new Node(), host = new Node(), prompt = new Node();
  Object.assign(prompt, { value: "An untouched draft", selectionStart: 3, selectionEnd: 8, selectionDirection: "backward", closest: () => host });
  const state = { chat: {}, writable: true, nested: false, editingQueued: false };
  const find = new Node();
  const prior = globalThis.document;
  globalThis.document = { getElementById: id => id === "view" ? view : id === "expand-prompt" ? button : find,
    addEventListener() {}, createElement: () => new Node(),
    querySelector: () => state.nested ? {} : null, activeElement: prompt };
  t.after(() => { if (prior) globalThis.document = prior; else delete globalThis.document; });
  const ui = composerExpand(prompt, {
    current: () => state.chat, writable: () => state.writable,
    editingQueued: () => state.editingQueued,
    startDraft: () => { state.chat ??= {}; },
  });
  const key = fields => { const event = new Key({ target: prompt, ...fields }); host.listeners.get("keydown")(event); return event; };
  const toggle = fields => key({ code: "KeyE", ctrlKey: true, shiftKey: true, ...fields });
  return { view, button, host, prompt, state, ui, key, toggle, find };
}

test("expansion changes only layout and returns focus without rewriting draft or selection", t => {
  const f = fixture(t);
  const before = [f.prompt.value, f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection];
  assert.ok(f.toggle().defaultPrevented);
  assert.ok(f.view.classes.has("expanded"));
  assert.equal(f.button.attrs.get("aria-expanded"), "true");
  f.toggle({ repeat: true });
  assert.ok(f.view.classes.has("expanded"));
  f.button.onclick();
  assert.equal(f.view.classes.has("expanded"), false);
  assert.equal(document.activeElement, f.prompt);
  assert.deepEqual([f.prompt.value, f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection], before);
});

test("Find is available only in an expanded ordinary writable draft", t => {
  const f = fixture(t); f.ui.sync();
  assert.equal(f.find.disabled, true);
  f.toggle(); assert.equal(f.find.disabled, false);
  f.state.editingQueued = true; f.ui.sync(); assert.equal(f.find.disabled, true);
  f.state.editingQueued = false; f.ui.sync(); assert.equal(f.find.disabled, false);
  f.ui.collapse(); assert.equal(f.find.disabled, true);
});

test("Escape owns collapse and transferred repeats while popovers and composition retain their keys", t => {
  const f = fixture(t); f.toggle();
  assert.equal(f.key({ key: "Escape", target: new Select() }).defaultPrevented, false);
  f.state.nested = true;
  assert.equal(f.key({ key: "Escape" }).defaultPrevented, false);
  f.state.nested = false;
  f.prompt.listeners.get("compositionstart")();
  assert.ok(f.key({ key: "Escape" }).stopped);
  assert.ok(f.view.classes.has("expanded"));
  f.prompt.listeners.get("compositionend")();
  assert.ok(f.key({ key: "Escape" }).stopped);
  assert.equal(f.view.classes.has("expanded"), false);
  assert.ok(f.key({ key: "Escape", repeat: true }).stopped);
  f.host.listeners.get("keyup")(new Key({ key: "Escape" }));
  assert.equal(f.key({ key: "Escape" }).defaultPrevented, false);
});

test("shortcuts stay in Message and changing chats or losing editability ends the expanded view", t => {
  const f = fixture(t);
  for (const fields of [{ target: f.button }, { isComposing: true }, { altKey: true }, { metaKey: true }]) {
    f.toggle(fields); assert.equal(f.view.classes.has("expanded"), false);
  }
  f.toggle(); f.state.chat = {}; f.ui.sync();
  assert.equal(f.view.classes.has("expanded"), false);
  f.toggle(); f.state.writable = false; f.ui.sync();
  assert.equal(f.view.classes.has("expanded"), false);
  assert.equal(f.button.disabled, true);
  f.button.onclick(); assert.equal(f.view.classes.has("expanded"), false);
  f.state.writable = true; f.ui.sync(); f.toggle(); f.ui.collapse();
  assert.equal(f.view.classes.has("expanded"), false);
  f.state.chat = undefined; f.toggle();
  assert.ok(f.state.chat);
  f.prompt.value = "First typed text"; f.ui.sync();
  assert.ok(f.view.classes.has("expanded"));
});
