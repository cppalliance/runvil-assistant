import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { activityDisclosure, isActivityBulkToggle, observeActivityDisclosure } = await loadSource("turns/activity-disclosure.ts");

class Element {
  constructor(tag = "div") { this.tag = tag; }
  children = []; listeners = new Map(); open = false; hidden = false; attrs = new Map();
  get isConnected() { return this.connected || !!this.parentElement?.isConnected; }
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  prepend(node) { node.parentElement = this; this.children.unshift(node); }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  querySelectorAll(tag) { return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]); }
  checkVisibility() { return this.isConnected && !this.hidden && (!this.parentElement || this.parentElement.checkVisibility()); }
  setAttribute(name, value) { this.attrs.set(name, value); }
  addEventListener(type, run, options) {
    const listeners = this.listeners.get(type) ?? []; listeners.push({ run, once: options?.once }); this.listeners.set(type, listeners);
  }
  dispatchEvent(event) {
    if (!event.target) Object.defineProperty(event, "target", { value: this });
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) {
      listener.run(event);
      if (listener.once) this.listeners.set(event.type, this.listeners.get(event.type).filter(item => item !== listener));
    }
    if (event.bubbles) this.parentElement?.dispatchEvent(event);
    return true;
  }
}

function fixture(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = { createElement: tag => new Element(tag), activeElement: {} };
  t.after(() => { if (original) Object.defineProperty(globalThis, "document", original); else delete globalThis.document; });
  const transcript = new Element(), root = new Element(), outer = new Element("details"), tool = new Element("details");
  const warning = new Element("p"); warning.textContent = "The tool may have made changes. Check before retrying.";
  transcript.connected = true; transcript.append(root); root.append(outer, warning); outer.append(tool);
  const owner = activityDisclosure(root);
  return { transcript, root, outer, tool, warning, owner, button: () => root.querySelectorAll("button")[0] };
}

test("terminal controls preserve existing disclosure state and explicitly expand/collapse only owned details", t => {
  const f = fixture(t); f.outer.open = true;
  assert.equal(f.button(), undefined);
  f.owner.complete(); f.owner.complete();
  assert.equal(f.root.querySelectorAll("button").length, 1);
  assert.deepEqual([f.outer.open, f.tool.open], [true, false]);
  assert.equal(f.button().textContent, "Show all activity");
  const focus = document.activeElement;
  f.button().onclick();
  assert.deepEqual([f.outer.open, f.tool.open], [true, true]);
  assert.equal(f.button().textContent, "Collapse activity");
  f.button().onclick();
  assert.deepEqual([f.outer.open, f.tool.open], [false, false]);
  assert.equal(f.warning.hidden, false); assert.equal(document.activeElement, focus);
});

test("native bulk toggles suppress only their own auto-scroll and clear after coalesced toggle delivery", t => {
  const f = fixture(t); f.owner.complete(); f.button().onclick();
  assert.equal(isActivityBulkToggle(f.outer), true);
  assert.equal(isActivityBulkToggle(f.tool), true);
  assert.equal(isActivityBulkToggle(new Element("details")), false);
  f.outer.dispatchEvent(new Event("toggle")); f.tool.dispatchEvent(new Event("toggle"));
  assert.equal(isActivityBulkToggle(f.outer), false);
  assert.equal(isActivityBulkToggle(f.tool), false);
  f.tool.open = false; f.tool.dispatchEvent(new Event("toggle"));
  assert.equal(f.button().textContent, "Show all activity");
});

test("only validated explicit root gestures release Find ownership, never nested/lookalike/detached events", t => {
  const f = fixture(t), released = [];
  observeActivityDisclosure(f.transcript, root => released.push(root));
  f.owner.complete();
  for (const target of [f.root, f.tool, f.transcript]) target.dispatchEvent(new Event("activity-disclosure", { bubbles: true }));
  assert.deepEqual(released, []);
  f.button().onclick(); assert.deepEqual(released, [f.root]);
  f.root.parentElement = undefined;
  f.button().onclick(); assert.deepEqual(released, [f.root]);
  assert.deepEqual([f.outer.open, f.tool.open], [true, true]);
});

test("hidden/replaced controls and transferred repeat or composition cannot toggle another view", t => {
  const f = fixture(t); f.owner.complete(); const button = f.button();
  for (const fields of [{ repeat: true }, { isComposing: true }]) {
    for (const key of ["Enter", " "]) {
      let prevented = false;
      button.onkeydown({ key, ...fields, preventDefault() { prevented = true; } });
      assert.equal(prevented, true);
    }
  }
  button.hidden = true; button.onclick(); assert.equal(f.outer.open, false);
  button.hidden = false; button.parentElement = new Element(); button.onclick();
  assert.equal(f.outer.open, false);
  const empty = new Element(); activityDisclosure(empty).complete(); assert.equal(empty.children.length, 0);
});
