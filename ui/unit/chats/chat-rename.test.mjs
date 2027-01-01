import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { chatTitleEditor } = await loadSource("chats/chat-rename.ts");

class Element {
  constructor(tag = "div") { this.tag = tag; }
  children = []; listeners = new Map(); attributes = new Map(); hidden = false; value = "";
  get isConnected() { return document.body.contains(this); }
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  before(node) { const parent = this.parentElement; node.parentElement = parent; parent.children.splice(parent.children.indexOf(this), 0, node); }
  after(node) { const parent = this.parentElement; node.parentElement = parent; parent.children.splice(parent.children.indexOf(this) + 1, 0, node); }
  remove() { this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  querySelector(selector) { return this.children.find(child => child.tag === selector || selector === 'button[type="button"]' && child.tag === "button") ?? this.children.map(child => child.querySelector(selector)).find(Boolean); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  closest() { return null; }
  matches() { return false; }
  checkVisibility() { return !this.hidden && (!this.parentElement || this.parentElement.checkVisibility()); }
  focus() { document.activeElement = this; }
  select() { this.focus(); this.selectionStart = 0; this.selectionEnd = this.value.length; }
  addEventListener(type, run) { this.listeners.set(type, run); }
  event(type, fields = {}) {
    const event = { target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...fields };
    this.listeners.get(type)?.(event); this["on" + type]?.(event);
  }
  showModal() { this.open = true; }
  close() { this.open = false; this.event("close"); }
}
function fixture(t) {
  const saved = new Map(["document", "HTMLElement", "Node"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const document = new Element(), body = new Element(), dialog = new Element("dialog");
  document.body = body; document.createElement = tag => new Element(tag);
  Object.assign(globalThis, { document, HTMLElement: Element, Node: Element });
  t.after(() => { for (const [name, value] of saved) { if (value) Object.defineProperty(globalThis, name, value); else delete globalThis[name]; } });
  const form = new Element("form"), input = new Element("input"), cancel = new Element("button"), button = new Element("button"), fallback = new Element("textarea");
  form.append(input, cancel); dialog.append(form); body.append(dialog, button, fallback);
  button.textContent = "Original"; const applied = []; let available = true;
  const target = { button, available: () => available, apply: title => { applied.push(title); button.textContent = title; } };
  const editor = chatTitleEditor(dialog, fallback);
  return { editor, target, button, applied, document, fallback, unavailable() { available = false; },
    form: () => body.children.find(node => node.className === "chat-rename-inline") };
}
test("inline title captures its target, validates blanks, and commits trimmed text only once", t => {
  const f = fixture(t); f.editor.inline(f.target);
  const form = f.form(), input = form.querySelector("input");
  assert.deepEqual([input.value, input.selectionStart, input.selectionEnd], ["Original", 0, 8]);
  input.value = " "; form.event("submit");
  assert.equal(form.querySelector("p").textContent, "Enter a chat title.");
  assert.equal(f.button.textContent, "Original");
  input.value = " New title "; input.event("compositionstart"); form.event("submit");
  input.event("compositionend"); form.event("keydown", { key: "Enter", repeat: true });
  assert.deepEqual(f.applied, []);
  form.event("keydown", { key: "Enter", target: input });
  assert.deepEqual(f.applied, ["New title"]); assert.equal(f.form(), undefined);
  assert.equal(document.activeElement, f.button);
});
test("Escape restores title focus while outside cancellation and invalidation never apply", t => {
  const f = fixture(t); f.editor.inline(f.target); f.form().event("keydown", { key: "Escape" });
  assert.equal(document.activeElement, f.button);
  f.editor.inline(f.target); f.document.event("pointerdown", { target: f.fallback }); f.fallback.focus();
  assert.equal(f.form(), undefined); assert.equal(document.activeElement, f.fallback);
  f.editor.inline(f.target); f.unavailable(); f.editor.sync();
  assert.equal(f.form(), undefined); assert.equal(f.button.hidden, false); assert.deepEqual(f.applied, []);
});
