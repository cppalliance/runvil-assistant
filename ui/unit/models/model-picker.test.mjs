import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { modelPicker } = await loadSource("models/model-picker.ts");
class Node {
  style = { setProperty() {} };
  getBoundingClientRect() { return { top: 400 }; }
  hidden = false; value = ""; dataset = {}; listeners = {}; selectionStart = 2; selectionEnd = 4;
  addEventListener(type, fn) { this.listeners[type] = fn; }
  focus() { document.activeElement = this; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  matches() { return !!this.open; }
  showPopover() { this.open = true; }
  hidePopover() { this.open = false; }
}
function setup(t) {
  const names = ["document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLFormElement", "window", "getComputedStyle"];
  const prior = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const nodes = Object.fromEntries(["choose", "model", "find-model", "model-selection-status", "model-form", "cancel"].map(id => [id, new Node()]));
  const prompt = new Node(), panel = new Node(), chosen = [];
  Object.assign(globalThis, { document: { getElementById: id => nodes[id], activeElement: prompt }, HTMLElement: Node, HTMLInputElement: Node, HTMLButtonElement: Node, HTMLFormElement: Node, window: { addEventListener() {} }, getComputedStyle: () => ({ getPropertyValue: () => "44px" }) });
  t.after(() => names.forEach((name, i) => { if (prior[i]) Object.defineProperty(globalThis, name, prior[i]); else delete globalThis[name]; }));
  const state = { chat: {}, available: true };
  const picker = modelPicker(panel, prompt, () => state.chat, () => state.available, value => { chosen.push(value); prompt.focus(); });
  return { nodes, prompt, panel, state, picker, chosen };
}
test("manual and catalog selection use the same opening chat and eligibility guard", t => {
  const f = setup(t); f.picker.open("first/model"); f.state.chat = {};
  f.picker.select("second/model"); assert.deepEqual(f.chosen, []); assert.equal(f.nodes["model-selection-status"].hidden, false);
  f.picker.close(); f.picker.open("first/model"); f.state.available = false;
  f.nodes.model.value = "exact/manual"; f.nodes["model-form"].onsubmit({ preventDefault() {} }); assert.deepEqual(f.chosen, []);
  f.state.available = true; f.nodes["model-form"].onsubmit({ preventDefault() {} });
  assert.deepEqual(f.chosen, ["exact/manual"]); assert.equal(f.panel.open, false); assert.equal(document.activeElement, f.prompt);
  f.picker.select("late"); assert.deepEqual(f.chosen, ["exact/manual"]);
});
test("Escape restores the opening caret while cancellation never selects", t => {
  const f = setup(t); f.picker.open("");
  f.panel.listeners.keydown({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(document.activeElement, f.prompt); assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd], [2, 4]); assert.deepEqual(f.chosen, []);
});
