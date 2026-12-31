import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { fileTabs } = await loadSource("files/file-tabs.ts");

class Node {
  children = []; style = {}; hidden = false; offsetWidth = 180; offsetHeight = 100;
  append(...items) { for (const item of items) { this.children.push(item); item.parent = this; } }
  after(item) { this.menu = item; }
  remove() { this.parent.children = this.parent.children.filter(item => item !== this); this.parent = null; }
  replaceChildren() { for (const item of this.children) item.parent = null; this.children = []; }
  contains(node) { return this === node || this.children.some(item => item.contains(node)); }
  checkVisibility() { return !this.hidden && (!this.parent || this.parent.checkVisibility()); }
  focus() { document.activeElement = this; }
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 20, bottom: 50 }; }
  matches() { return !!this.open; }
  showPopover() { this.open = true; this.children.find(item => item.autofocus)?.focus(); }
  hidePopover() { this.onbeforetoggle?.({ newState: "closed" }); this.open = false; }
}
class MouseEvent {
  clientX = 790; clientY = 590;
  preventDefault() { this.defaultPrevented = true; }
}
function fixture(t) {
  const saved = new Map(["document", "MouseEvent", "innerWidth", "innerHeight"]
    .map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, { document: { createElement: () => new Node() }, MouseEvent, innerWidth: 800, innerHeight: 600 });
  t.after(() => {
    for (const [name, value] of saved) {
      if (value) Object.defineProperty(globalThis, name, value); else delete globalThis[name];
    }
  });
  const root = new Node(), activated = [], closed = [];
  let empty = 0;
  const tabs = fileTabs(root, { activate: tab => activated.push(tab), closed: tab => closed.push(tab), empty: () => { empty++; } });
  const menu = root.menu;
  const show = index => root.children[index].oncontextmenu(new MouseEvent());
  const action = index => menu.children[index].onclick();
  return { root, menu, tabs, activated, closed, show, action, empty: () => empty };
}
const project = name => ({ kind: "project", project: "one", path: "/project/" + name });

test("menu inspection keeps active preview; bulk close preserves survivors and records left-to-right for reverse reopen", t => {
  const f = fixture(t);
  const [a, b, c, d] = ["a", "b", "c", "d"].map(project);
  for (const tab of [a, b, c, d, b]) f.tabs.open(tab);
  let reads = f.activated.length;
  f.show(2);
  assert.equal(f.tabs.current(), b); assert.equal(f.activated.length, reads);
  assert.equal(f.menu.style.left, "612px"); assert.equal(f.menu.style.top, "492px");
  f.action(2);
  assert.equal(f.tabs.current(), b); assert.equal(f.activated.length, reads);
  assert.deepEqual(f.closed, [d]);
  f.tabs.open(d); reads = f.activated.length;
  f.show(1); f.action(1);
  assert.equal(f.tabs.current(), b); assert.equal(f.activated.length, reads + 1);
  assert.deepEqual(f.closed, [d, a, c, d]);
  assert.equal(f.root.children.length, 1);
  f.show(0);
  assert.equal(f.menu.children[1].disabled, true); assert.equal(f.menu.children[2].disabled, true);
  f.action(1); f.action(2);
  assert.equal(f.root.children.length, 1);
  f.action(0); assert.equal(f.empty(), 1);
});

test("same-name snapshots remain distinct and removed, hidden or replaced contexts cannot close a later tab", t => {
  const f = fixture(t);
  const a = { kind: "snapshot", file: { name: "same.txt", text: "one" }, owner: {} };
  const b = { kind: "snapshot", file: { name: "same.txt", text: "two" }, owner: {} };
  f.tabs.open(a); f.tabs.open(b); f.show(0); f.action(1);
  assert.equal(f.tabs.current(), a); assert.deepEqual(f.closed, [b]);
  f.tabs.open(b); f.show(0);
  f.root.hidden = true; f.action(1);
  assert.equal(f.root.children.length, 2);
  f.root.hidden = false; f.show(0);
  f.tabs.retain(tab => tab === b);
  f.action(0); assert.equal(f.tabs.current(), b); assert.deepEqual(f.closed, [b]);
  f.show(0); f.tabs.clear(); f.tabs.open(project("new")); f.action(1);
  assert.equal(f.tabs.current().path, "/project/new"); assert.equal(f.root.children.length, 1);
});

test("Shift+F10 owns only its tab, respects IME/repeats and offers keyboard menu navigation", t => {
  const f = fixture(t); f.tabs.open(project("a")); f.tabs.open(project("b"));
  const button = f.root.children[0].children[0];
  const key = values => ({ key: "F10", shiftKey: true, preventDefault() { this.defaultPrevented = true; }, ...values });
  for (const fields of [{ isComposing: true }, { ctrlKey: true }, { repeat: true }]) {
    button.onkeydown(key(fields)); assert.equal(f.menu.open, undefined);
  }
  button.onkeydown(key({}));
  assert.equal(f.menu.open, true); assert.equal(f.tabs.current().path, "/project/b");
  f.menu.onkeydown(key({ key: "ArrowDown" }));
  assert.equal(document.activeElement, f.menu.children[1]);
  f.menu.hidePopover(); f.action(1);
  assert.equal(f.root.children.length, 2);
});
