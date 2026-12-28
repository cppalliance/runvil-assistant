import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./load-source.mjs";
const { chatSearch } = await loadSource("chat-search.ts");
class Nodes extends Array { item(index) { return this[index] ?? null; } }
class Node {
  children = new Nodes(); attrs = new Map(); listeners = new Map(); value = "";
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Nodes(...nodes); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  removeAttribute(key) { this.attrs.delete(key); }
  focus() {} scrollIntoView() {}
  addEventListener(type, run) { const list = this.listeners.get(type) ?? []; list.push(run); this.listeners.set(type, list); }
  event(type, fields = {}) {
    const event = { key: "", prevented: false, stopped: false, preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...fields };
    for (const run of this.listeners.get(type) ?? []) { run(event); if (event.stopped) return event; }
    this["on" + type]?.(event); return event;
  }
}
test("chat search retains recent/title/draft matching and waits for modal close before keyboard handoff", t => {
  const dialog = new Node(), input = new Node(), results = new Node(), empty = new Node();
  const calls = [];
  globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), querySelector: () => dialog.open ? dialog : null });
  t.after(() => { delete globalThis.document; });
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  const entries = [
    { title: "Same title", draft: "First draft", body: { children: [] }, choose: row => calls.push(["first", row]) },
    { title: "Same title", draft: "Second draft", body: { children: [] }, choose: row => calls.push(["second", row]) },
  ];
  const open = chatSearch(dialog, input, results, empty, () => entries);
  open(); assert.equal(results.children.length, 2);
  input.value = "SECOND"; input.event("input"); assert.equal(results.children.length, 1);
  input.event("compositionstart"); input.event("keydown", { key: "Enter", isComposing: true });
  assert.equal(dialog.open, true); assert.equal(calls.length, 0);
  input.event("compositionend"); input.event("keydown", { key: "Enter", repeat: true }); assert.equal(dialog.open, true);
  input.event("keydown", { key: "Enter" }); assert.equal(dialog.open, false); assert.equal(calls.length, 0);
  dialog.onclose(); assert.deepEqual(calls, [["second", undefined]]);
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  document.event("keyup", { key: "Enter" });
  open(); input.value = "no match"; input.event("input"); assert.equal(empty.hidden, false);
  input.value = "   "; input.event("input"); assert.equal(results.children.length, 2);
  input.event("keydown", { key: "ArrowUp" }); input.event("keydown", { key: "Enter" }); dialog.onclose();
  assert.deepEqual(calls, [["second", undefined], ["second", undefined]]);
  open(); input.event("compositionstart"); dialog.close(); dialog.onclose(); assert.equal(calls.length, 2);
  open(); input.event("keydown", { key: "Enter" }); dialog.onclose();
  assert.deepEqual(calls.at(-1), ["first", undefined]);
});
