import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { quoteList, quoteChip } = await loadSource("composer/quotes.ts");

class Node {
  children = []; style = {}; open = false;
  append(...nodes) { for (const node of nodes) { this.children.push(node); node.parent = this; } }
  replaceChildren(...nodes) { for (const node of this.children) node.parent = undefined; this.children = []; this.append(...nodes); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  setAttribute(key, value) { this[key] = value; }
  matches() { return this.open; }
  showPopover() { this.open = true; }
  hidePopover() { this.open = false; }
  focus() { document.activeElement = this; }
}
function setup(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = { createElement: () => new Node() };
  t.after(() => { if (original) Object.defineProperty(globalThis, "document", original); else delete globalThis.document; });
  const host = new Node(), prompt = new Node(), calls = [];
  let current = ["Same", "Middle", "Same"], writable = true;
  const show = quoteList(host, () => writable, (expected, next) => {
    if (expected !== current) return false;
    calls.push(next); current = next; prompt.focus(); return true;
  });
  show(current);
  return { host, prompt, calls, show, get current() { return current; },
    replace(next, render = true) { current = next; if (render) show(current); }, lock(locked = true) { writable = !locked; show(current); },
    preview: () => host.children[0].children[1],
    button(index) { return this.preview().children[index * 2 + 1]; },
  };
}

test("removing one exact excerpt preserves duplicates/order and keeps keyboard review on the remaining excerpt", t => {
  const f = setup(t);
  const old = f.button(0);
  f.preview().showPopover(); old.onclick();
  assert.deepEqual(f.current, ["Middle", "Same"]);
  assert.equal(f.preview().open, true); assert.equal(document.activeElement, f.button(0));
  old.onclick(); assert.equal(f.calls.length, 1, "detached action cannot remove another excerpt");
  f.button(1).onclick(); assert.deepEqual(f.current, ["Middle"]);
  assert.equal(document.activeElement, f.button(0));
  f.button(0).onclick(); assert.deepEqual(f.current, []); assert.equal(f.host.hidden, true);
  assert.equal(document.activeElement, f.prompt);
});

test("replacement and admission locks invalidate prior excerpt actions, while remove-all keeps its existing meaning", t => {
  const f = setup(t), old = f.button(1);
  f.replace(["New owner before redraw"], false); old.onclick(); assert.equal(f.calls.length, 0);
  f.replace(["Different chat"]); old.onclick(); assert.deepEqual(f.current, ["Different chat"]);
  const button = f.button(0); f.lock(); assert.equal(button.disabled, true);
  button.onclick(); assert.deepEqual(f.current, ["Different chat"]);
  f.host.children[0].children[2].onclick(); assert.equal(f.calls.length, 0);
  f.lock(false);
  f.host.children[0].children[2].onclick(); assert.deepEqual(f.current, []);
});

test("held Enter/IME cannot cascade and Escape returns to the live chip; historical chips remain read-only", t => {
  const f = setup(t);
  for (const fields of [{ key: "Enter", repeat: true }, { key: "Enter", isComposing: true }, { key: " ", repeat: true }]) {
    let prevented = false;
    f.button(0).onkeydown({ ...fields, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
  }
  f.preview().showPopover();
  f.preview().onkeydown({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(f.preview().open, false); assert.equal(document.activeElement, f.host.children[0].children[0]);
  const historical = quoteChip(["Sent passage"]);
  assert.equal(historical.children[1].children[0].textContent, "“Sent passage”");
  assert.equal(historical.children[1].children[0].children.length, 0);
});

test("chat replacement and return cannot revive old per-excerpt or remove-all controls", t => {
  const f = setup(t), first = f.current, old = f.button(0), oldClear = f.host.children[0].children[2];
  f.replace(["Another chat"]); oldClear.onclick(); assert.deepEqual(f.current, ["Another chat"]);
  f.replace(first);
  old.onclick(); oldClear.onclick(); assert.equal(f.calls.length, 0); assert.equal(f.current, first);
  f.button(0).onclick(); assert.deepEqual(f.current, ["Middle", "Same"]);
});
