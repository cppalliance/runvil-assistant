import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "./load-source.mjs";
const { commandPalette } = await loadSource("command-palette.ts");
class Children extends Array { item(index) { return this[index] ?? null; } }
class Node {
  children = new Children(); attributes = new Map(); listeners = new Map();
  value = ""; textContent = ""; hidden = false; isConnected = true;
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Children(...nodes); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  checkVisibility() { return !this.hidden; }
  focus() { document.activeElement = this; }
  scrollIntoView() {}
  addEventListener(type, run) { const list = this.listeners.get(type) ?? []; list.push(run); this.listeners.set(type, list); }
  event(type, values = {}) {
    const event = { isComposing: false, repeat: false, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...values };
    for (const run of this.listeners.get(type) ?? []) { run(event); if (event.stopped) return event; }
    this['on' + type]?.(event); return event;
  }
}
let current;
beforeEach(t => {
  globalThis.HTMLElement = Node;
  globalThis.document = Object.assign(new Node(), { activeElement: null, createElement: () => new Node(), querySelector: () => current?.open ? current : null });
  t.after(() => { delete globalThis.HTMLElement; delete globalThis.document; current = undefined; });
});
function setup(entries) {
  const input = new Node(), results = new Node(), empty = new Node(), close = new Node(), prompt = new Node();
  prompt.value = "Do not send"; prompt.selectionStart = 3; prompt.selectionEnd = 8; prompt.focus();
  const dialog = new Node(); dialog.open = false;
  dialog.querySelector = selector => ({ input, button: close, '[role="listbox"]': results, '[role="status"]': empty })[selector];
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; }; current = dialog;
  const open = commandPalette(dialog, entries, prompt);
  return { input, results, empty, close, prompt, dialog, open, flush: () => dialog.onclose() };
}

test("filter and arrows work; IME and held Enter cannot dispatch; handoff waits for close", () => {
  const calls = [];
  const view = setup(() => [
    { id: "first", title: "First action", run: () => calls.push("first") },
    { id: "settings", title: "Settings", keys: "Ctrl+,", run: () => calls.push(view.dialog.open ? "stacked" : "settings") },
    { id: "unavailable", title: "Unavailable", run: undefined },
  ]);
  view.open(); assert.equal(view.results.children.length, 2);
  view.input.event("keydown", { key: "ArrowDown" });
  assert.equal(view.results.children[1].attributes.get("aria-selected"), "true");
  view.input.value = "sett"; view.input.event("input"); assert.equal(view.results.children.length, 1);
  view.input.event("compositionstart"); view.input.event("keydown", { key: "Enter", isComposing: true });
  assert.equal(view.dialog.open, true); assert.deepEqual(calls, []);
  view.input.event("compositionend"); view.input.event("keydown", { key: "Enter", repeat: true });
  assert.equal(view.dialog.open, true);
  view.input.event("keydown", { key: "Enter" }); assert.equal(view.dialog.open, false); assert.deepEqual(calls, []);
  view.flush(); assert.deepEqual(calls, ["settings"]);
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  document.event("keyup", { key: "Enter" });
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, false);
  view.flush(); assert.deepEqual(calls, ["settings"]);
});

test("availability is checked at selection and close; cancel preserves draft and focus", () => {
  let enabled = true, calls = 0;
  const view = setup(() => [{ id: "model", title: "Choose model", run: enabled ? () => { calls++; } : undefined }]);
  view.open(); enabled = false; view.input.event("keydown", { key: "Enter" });
  assert.equal(view.dialog.open, true); assert.equal(view.results.children.length, 0); assert.equal(calls, 0);
  view.close.onclick(); view.flush(); assert.equal(document.activeElement, view.prompt);
  assert.deepEqual([view.prompt.value, view.prompt.selectionStart, view.prompt.selectionEnd], ["Do not send", 3, 8]);
  enabled = true; view.open(); view.input.event("keydown", { key: "Enter" }); enabled = false; view.flush();
  assert.equal(calls, 0); assert.equal(document.activeElement, view.prompt);
  current = { open: true }; view.open(); assert.equal(view.dialog.open, false);
});
