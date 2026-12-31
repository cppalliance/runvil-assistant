import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { keyboardHelp } = await loadSource("shell/keyboard-help.ts");

class Node extends EventTarget {
  hidden = false;
  constructor(textContent = "") { super(); this.textContent = textContent; }
  focus() { document.activeElement = this; }
}
class Input extends Node {
  value = ""; selectionStart = 0; selectionEnd = 0; selectionDirection = "none"; isConnected = true;
  closest() { return null; }
  setSelectionRange(start, end, direction) {
    this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction;
  }
}
function key(target, name, fields = {}) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), { key: name, ...fields });
  target.dispatchEvent(event);
  return event;
}
function fixture(t) {
  globalThis.HTMLElement = Node;
  globalThis.HTMLInputElement = Input;
  globalThis.HTMLTextAreaElement = Input;
  globalThis.document = new EventTarget();
  t.after(() => { delete globalThis.HTMLElement; delete globalThis.HTMLInputElement; delete globalThis.HTMLTextAreaElement; delete globalThis.document; });
  const input = new Input(), empty = new Node(), dialog = new Node();
  const rows = [
    ["Window zoom in", "Ctrl+="], ["Window zoom out", "Ctrl+-"], ["Reset window zoom", "Ctrl+0"],
    ["Toggle sidebar", "Ctrl+B", "Ctrl+Shift+S"], ["Stop a reply", "Esc"],
  ].map(([title, ...spelling]) => {
    const label = new Node(title), keys = new Node();
    keys.tagName = "DD"; keys.querySelectorAll = () => spelling.map(text => new Node(text));
    label.nextElementSibling = keys;
    return { label, keys };
  });
  dialog.querySelector = selector => selector === "input" ? input : empty;
  dialog.querySelectorAll = () => rows.map(row => row.label);
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const open = keyboardHelp(dialog);
  function search(query) { input.value = query; input.dispatchEvent(new Event("input")); }
  function visible() {
    for (const row of rows) assert.equal(row.keys.hidden, row.label.hidden);
    return rows.filter(row => !row.label.hidden).map(row => row.label.textContent);
  }
  return { input, empty, dialog, rows, open, search, visible };
}

test("shortcut help matches labels and individual displayed keys, restores ordered pairs and resets on reopen", t => {
  const f = fixture(t), all = f.visible();
  f.open(); assert.equal(document.activeElement, f.input);
  f.search("  ZoOm  "); assert.deepEqual(f.visible(), all.slice(0, 3));
  f.search("ctrl+="); assert.deepEqual(f.visible(), ["Window zoom in"]);
  f.search("ctrl+shift+s"); assert.deepEqual(f.visible(), ["Toggle sidebar"]);
  f.search("ESC"); assert.deepEqual(f.visible(), ["Stop a reply"]);
  f.search("Escape"); assert.deepEqual(f.visible(), []); assert.equal(f.empty.hidden, false);
  f.search("Ctrl+B / Ctrl+Shift+S"); assert.deepEqual(f.visible(), []);
  f.search("  "); assert.deepEqual(f.visible(), all); assert.equal(f.empty.hidden, true);
  f.search("unknown"); f.dialog.close(); f.open();
  assert.equal(f.input.value, ""); assert.deepEqual(f.visible(), all); assert.equal(f.empty.hidden, true);
});

test("search Enter is inert, nonempty Escape closes once, and held Done Enter cannot reach the draft", t => {
  const f = fixture(t); f.open(); f.search("zoom");
  // Deliver the input event to the dialog listener with its bubbling target.
  const enter = new Event("keydown", { cancelable: true });
  Object.defineProperties(enter, { key: { value: "Enter" }, target: { value: f.input } });
  f.dialog.dispatchEvent(enter);
  assert.equal(enter.defaultPrevented, true); assert.equal(f.dialog.open, true);
  const composing = key(f.dialog, "Escape", { isComposing: true });
  assert.equal(composing.defaultPrevented, false); assert.equal(f.dialog.open, true);
  assert.equal(key(f.dialog, "Escape").defaultPrevented, true); assert.equal(f.dialog.open, false);
  f.open(); key(document, "Enter"); key(f.dialog, "Enter"); f.dialog.close();
  let draftEvents = 0;
  document.addEventListener("keydown", () => { draftEvents++; });
  assert.equal(key(document, "Enter", { repeat: true }).defaultPrevented, true);
  assert.equal(draftEvents, 0);
  document.dispatchEvent(Object.assign(new Event("keyup"), { key: "Enter" }));
  assert.equal(key(document, "Enter").defaultPrevented, false); assert.equal(draftEvents, 1);
});

test("close restores selection after native focus return only while the original field and value still apply", t => {
  const f = fixture(t), origin = new Input(), elsewhere = new Input();
  origin.value = "Keep this unsent draft";
  for (const outcome of ["same", "changed", "disconnected", "other-focus", "inert"]) {
    origin.value = "Keep this unsent draft"; origin.isConnected = true; origin.closest = () => null;
    origin.focus(); origin.setSelectionRange(5, 9, "backward"); f.open();
    f.dialog.close(); origin.focus(); origin.setSelectionRange(0, 0, "none");
    if (outcome === "changed") origin.value = "Updated draft";
    if (outcome === "disconnected") origin.isConnected = false;
    if (outcome === "other-focus") elsewhere.focus();
    if (outcome === "inert") origin.closest = () => origin;
    f.dialog.dispatchEvent(new Event("close"));
    assert.deepEqual([origin.selectionStart, origin.selectionEnd, origin.selectionDirection],
      outcome === "same" ? [5, 9, "backward"] : [0, 0, "none"], outcome);
    assert.equal(document.activeElement, outcome === "other-focus" ? elsewhere : origin);
    origin.setSelectionRange(2, 4, "forward");
    f.dialog.dispatchEvent(new Event("close"));
    assert.deepEqual([origin.selectionStart, origin.selectionEnd, origin.selectionDirection], [2, 4, "forward"]);
  }
});
