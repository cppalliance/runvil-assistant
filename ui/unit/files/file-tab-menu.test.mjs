import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { fileTabs } = await loadSource("files/file-tabs.ts");

class Node {
  children = []; style = {}; hidden = false; offsetWidth = 180; offsetHeight = 100;
  append(...items) { for (const item of items) { this.children.push(item); item.parent = this; } }
  insertBefore(item, before) {
    item.remove();
    this.children.splice(this.children.indexOf(before), 0, item); item.parent = this;
  }
  after(item) { this.menu = item; }
  remove() { this.parent.children = this.parent.children.filter(item => item !== this); this.parent = null; }
  replaceChildren() { for (const item of this.children) item.parent = null; this.children = []; }
  contains(node) { return this === node || this.children.some(item => item.contains(node)); }
  checkVisibility() { return !this.hidden && (!this.parent || this.parent.checkVisibility()); }
  get isConnected() { return true; }
  closest() { return null; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(type, listener) { this[type] = listener; }
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); }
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
  const listeners = new Map(), body = new Node();
  Object.assign(globalThis, { document: { body, createElement: () => new Node(),
    addEventListener: (type, listener) => listeners.set(type, listener) }, MouseEvent, innerWidth: 800, innerHeight: 600 });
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
  return { root, menu, tabs, activated, closed, show, action, listeners, empty: () => empty,
    review() { show(0); action(5); const dialog = body.children[0], form = dialog.children[0];
      return { dialog, form, cancel: form.children[2].children[0], confirm: form.children[2].children[1] }; } };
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

const keyEvent = (key = "Enter", fields = {}) => ({ key, preventDefault() { this.prevented = true; },
  stopImmediatePropagation() { this.stopped = true; }, ...fields });

test("close-all confirmation cancels without changes and closes exact reordered identities once", t => {
  const f = fixture(t), a = project("same.txt"), b = { kind: "snapshot", file: { name: "same.txt", text: "snapshot" }, owner: {} };
  f.tabs.open(a); f.tabs.open(b); f.tabs.open(project("last"));
  f.show(2); f.action(3);
  const order = [...f.root.children], reads = f.activated.length;
  for (const escape of [false, true]) {
    const r = f.review(); assert.equal(document.activeElement, r.cancel);
    assert.equal(r.form.children[0].textContent, "Close 3 tabs?");
    if (escape) r.dialog.oncancel(keyEvent("Escape")); else r.cancel.onclick();
    assert.deepEqual(f.root.children, order); assert.deepEqual(f.closed, []);
    assert.equal(document.activeElement, order[0].children[0]);
  }
  const r = f.review(), submit = r.form.onsubmit;
  submit(keyEvent()); submit(keyEvent());
  assert.equal(f.empty(), 1); assert.equal(f.activated.length, reads);
  assert.deepEqual(f.closed, [a, project("last"), b]);
  assert.equal(f.root.children.length, 0); assert.equal(r.dialog.open, false);
});

for (const mutation of ["replace", "reorder", "remove", "pin", "project", "hidden"]) {
  test("close-all retires captured confirmation after " + mutation, t => {
    const f = fixture(t); f.tabs.open(project("a")); f.tabs.open(project("b"));
    const r = f.review(), stale = r.form.onsubmit;
    f.tabs.retain(() => true); assert.equal(r.dialog.open, true, "ordinary sync preserves review");
    if (mutation === "replace" || mutation === "project") {
      f.tabs.clear(); f.tabs.open({ ...project("a"), project: "other" }); f.tabs.open(project("new"));
    } else if (mutation === "reorder") { f.show(0); f.action(4); }
    else if (mutation === "remove") f.tabs.retain(tab => tab.path.endsWith("b"));
    else if (mutation === "pin") { f.show(0); f.action(6); }
    else f.root.hidden = true;
    const rows = [...f.root.children], closed = [...f.closed];
    stale(keyEvent());
    assert.equal(r.dialog.open, false); assert.deepEqual(f.root.children, rows); assert.deepEqual(f.closed, closed);
    f.root.hidden = false;
    f.tabs.open(project("extra")); const newer = f.review();
    stale(keyEvent()); assert.equal(newer.dialog.open, true, "old callback cannot dismiss newer review");
  });
}

test("close-all holds activation keys through dismissal and rejects composition", t => {
  const f = fixture(t); f.tabs.open(project("a")); f.tabs.open(project("b"));
  for (const key of ["Enter", " "]) {
    const r = f.review();
    r.dialog.compositionstart(); r.form.onsubmit(keyEvent(key));
    assert.equal(f.root.children.length, 2); r.dialog.compositionend();
    const fresh = keyEvent(key); f.listeners.get("keydown")(fresh); assert.equal(fresh.prevented, undefined);
    r.cancel.onclick();
    const repeat = keyEvent(key, { repeat: true }); f.listeners.get("keydown")(repeat);
    assert.equal(repeat.prevented, true); assert.equal(repeat.stopped, true);
    f.listeners.get("keyup")(keyEvent(key));
  }
  const r = f.review(); f.listeners.get("keydown")(keyEvent()); r.form.onsubmit(keyEvent());
  assert.equal(f.empty(), 1, "a fresh Enter can confirm");
  const repeat = keyEvent("Enter", { repeat: true }); f.listeners.get("keydown")(repeat);
  assert.equal(repeat.prevented, true);
});

test("pins protect bulk-close candidates anchored to the menu target without selecting or reordering", t => {
  const f = fixture(t), [a, b, c, d] = ["a", "b", "c", "d"].map(project);
  for (const tab of [a, b, c, d, a]) f.tabs.open(tab);
  const rows = [...f.root.children], reads = f.activated.length;
  f.show(2); f.action(6);
  assert.deepEqual(f.root.children, rows); assert.equal(f.tabs.current(), a);
  assert.equal(f.activated.length, reads); assert.deepEqual(f.closed, []);
  assert.equal(rows[2].children[0].ariaDescription, "Pinned tab");
  f.show(1); assert.equal(f.menu.children[2].textContent, "Close unpinned tabs to right"); f.action(2);
  assert.deepEqual(f.closed, [d]); assert.equal(f.tabs.current(), a);
  f.show(1); assert.equal(f.menu.children[1].textContent, "Close other unpinned tabs"); f.action(1);
  assert.deepEqual(f.closed, [d, a]); assert.equal(f.tabs.current(), b);
  assert.deepEqual(f.root.children, [rows[1], rows[2]]);
  f.show(0); assert.equal(f.menu.children[1].disabled, true); assert.equal(f.menu.children[2].disabled, true);
  f.show(1); assert.equal(f.menu.children[6].textContent, "Unpin tab"); f.action(6);
  f.show(0); f.action(1); assert.deepEqual(f.closed, [d, a, c]);
});

test("pin offers retain exact live identity and intended state, while lifetime cleanup ignores pins", t => {
  const f = fixture(t), a = project("a"), b = project("b");
  f.tabs.open(a); f.tabs.open(b); f.show(0);
  const stalePin = f.menu.children[6].onclick;
  stalePin(); assert.equal(f.root.children[0].className, "pinned-file-tab");
  f.show(0); stalePin();
  assert.equal(f.menu.open, true); assert.equal(f.menu.children[6].textContent, "Unpin tab");
  assert.equal(f.root.children[0].className, "pinned-file-tab");
  const oldUnpin = f.menu.children[6].onclick;
  const rebound = { ...a }; f.tabs.open(rebound);
  assert.equal(f.root.children[0].className, "pinned-file-tab");
  f.tabs.retain(tab => tab === b); assert.deepEqual(f.closed, []);
  f.tabs.open(a); f.show(1); oldUnpin();
  assert.equal(f.menu.open, true); assert.equal(f.root.children[1].className, "");
  f.action(6); f.tabs.clear(); assert.equal(f.root.children.length, 0);
  f.tabs.open(a); assert.equal(f.root.children[0].className, "");
});

test("explicit close and Delete close pinned tabs; reopening starts unpinned", t => {
  const f = fixture(t), a = project("a"), b = project("b");
  f.tabs.open(a); f.tabs.open(b); f.show(0); f.action(6);
  f.root.children[0].children[0].onkeydown(keyEvent("Delete"));
  assert.deepEqual(f.closed, [a]); f.tabs.open(a);
  assert.equal(f.root.children[1].children[0].ariaDescription, null);
  f.show(1); f.action(6); f.tabs.close(); assert.deepEqual(f.closed, [a, a]);
  f.show(0); f.action(6); f.root.children[0].children[1].onclick();
  assert.deepEqual(f.closed, [a, a, b]); assert.equal(f.empty(), 1);
});

test("same-name snapshot pins follow immutable snapshot identity through owner rebinding", t => {
  const f = fixture(t);
  const first = { kind: "snapshot", file: { name: "same.txt", text: "first" }, owner: {} };
  const second = { kind: "snapshot", file: { name: "same.txt", text: "second" }, owner: {} };
  f.tabs.open(first); f.tabs.open(second); f.show(0); f.action(6);
  const rebound = { ...first, owner: {} }; f.tabs.open(rebound);
  assert.equal(f.root.children.length, 2); assert.equal(f.tabs.current(), rebound);
  assert.equal(f.root.children[0].className, "pinned-file-tab");
  assert.equal(f.root.children[1].className, "");
  f.show(1); assert.equal(f.menu.children[1].disabled, true);
  f.tabs.retain(tab => tab === second);
  assert.equal(f.tabs.current(), second); assert.deepEqual(f.closed, []);
  assert.equal(first.file.text, "first"); assert.equal(second.file.text, "second");
});

test("selection-only changes preserve Close all review and confirmation includes all pinned entries", t => {
  const f = fixture(t), a = project("a"), b = project("b");
  f.tabs.open(a); f.tabs.open(b); f.show(0); f.action(6);
  const r = f.review();
  assert.match(r.form.children[1].textContent, /including pinned tabs/);
  f.tabs.selectAdjacent("previous");
  assert.equal(r.dialog.open, true);
  r.form.onsubmit(keyEvent());
  assert.deepEqual(f.closed, [a, b]); assert.equal(f.root.children.length, 0);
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

test("moving exact entries preserves the active preview and makes cycling and close-right follow visible order", t => {
  const f = fixture(t), [a, b, c] = ["a", "b", "c"].map(project);
  for (const tab of [a, b, c, b]) f.tabs.open(tab);
  const [rowA, rowB, rowC] = f.root.children;
  const reads = f.activated.length;
  f.root.scrollLeft = 40;
  f.show(0);
  assert.equal(f.menu.children[3].disabled, true);
  f.action(3); assert.deepEqual(f.root.children, [rowA, rowB, rowC]);
  f.action(4);
  assert.deepEqual(f.root.children, [rowB, rowA, rowC]);
  assert.equal(f.tabs.current(), b); assert.equal(f.activated.length, reads);
  assert.equal(f.root.scrollLeft, 40);
  assert.equal(document.activeElement, rowA.children[0]);
  assert.equal(rowA.children[0].ariaSelected, "false"); assert.equal(rowA.children[0].tabIndex, -1);
  assert.equal(rowB.children[0].ariaSelected, "true"); assert.equal(rowB.children[0].tabIndex, 0);
  f.show(0); f.action(4);
  assert.deepEqual(f.root.children, [rowA, rowB, rowC]);
  assert.equal(document.activeElement, rowB.children[0]);
  assert.equal(f.tabs.current(), b); assert.equal(f.activated.length, reads);
  assert.deepEqual(f.closed, []); assert.equal(f.empty(), 0);
  f.show(2); assert.equal(f.menu.children[4].disabled, true); f.action(4); f.action(3);
  assert.deepEqual(f.root.children, [rowA, rowC, rowB]);
  f.tabs.selectAdjacent("previous"); assert.equal(f.tabs.current(), c);
  rowC.children[0].onkeydown({ key: "ArrowRight", preventDefault() {} });
  assert.equal(f.tabs.current(), b);
  f.show(0); f.action(2);
  assert.deepEqual(f.closed, [c, b]); assert.equal(f.tabs.current(), a);
});

test("reorder keeps same-name snapshots separate and stale offers cannot adopt or dismiss a newer menu", t => {
  const f = fixture(t);
  const a = { kind: "snapshot", file: { name: "same.txt", text: "one" }, owner: {} };
  const b = { kind: "snapshot", file: { name: "same.txt", text: "two" }, owner: {} };
  f.tabs.open(a); f.tabs.open(b);
  const [rowA, rowB] = f.root.children;
  f.show(0);
  const oldMove = f.menu.children[4].onclick, oldClose = f.menu.children[0].onclick;
  f.show(1);
  const focus = document.activeElement;
  oldMove(); oldClose();
  assert.equal(f.menu.open, true); assert.equal(document.activeElement, focus);
  assert.deepEqual(f.root.children, [rowA, rowB]); assert.deepEqual(f.closed, []);
  f.action(3);
  assert.deepEqual(f.root.children, [rowB, rowA]); assert.equal(f.tabs.current(), b);
  assert.equal(f.activated.length, 2);
  f.show(0); f.root.hidden = true; f.action(4);
  assert.deepEqual(f.root.children, [rowB, rowA]);
  f.root.hidden = false;
  f.show(0); const removed = f.menu.children[4].onclick;
  f.tabs.retain(tab => tab === a); f.tabs.open(b); f.show(0);
  removed(); assert.equal(f.menu.open, true); assert.deepEqual(f.closed, []);
  assert.equal(f.root.children[0], rowA); assert.notEqual(f.root.children[1], rowB);
  const cleared = f.menu.children[4].onclick;
  f.tabs.clear(); f.tabs.open(project("new")); f.show(0); cleared();
  assert.equal(f.menu.open, true); assert.equal(f.root.children.length, 1);
  assert.equal(f.menu.children[3].disabled, true); assert.equal(f.menu.children[4].disabled, true);
});
