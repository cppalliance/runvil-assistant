import { toastSpy } from "../shell/toast-spy.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";

const { projectTreeMenu } = await loadSource("files/project-tree.ts", { "./toasts": "./shell/toast-spy.mjs" });

class Element {
  children = []; listeners = new Map(); dataset = {}; style = {}; hidden = false; textContent = "";
  ariaExpanded = null; offsetWidth = 170; offsetHeight = 70;
  append(...items) { for (const item of items) { this.children.push(item); item.parent = this; } }
  after() {}
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  checkVisibility() { return !this.hidden && !!this.parent && this.parent.visible !== false; }
  closest() { return this; }
  focus() { document.activeElement = this; }
  getBoundingClientRect() { return { left: 0, bottom: 20 }; }
  matches() { return !!this.open; }
  showPopover() { this.open = true; this.children.find(child => child.autofocus && !child.hidden)?.focus(); }
  hidePopover() { this.open = false; }
  remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); this.parent = undefined; this.open = false; }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
}
class Button extends Element {}
class MouseEvent {
  constructor(target) { this.target = target; this.clientX = 0; this.clientY = 0; }
  preventDefault() { this.defaultPrevented = true; }
}

function fixture(t) {
  const saved = new Map(["toastFixture", "Element", "HTMLButtonElement", "MouseEvent", "document", "navigator", "window", "innerWidth", "innerHeight"]
    .map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const copies = [], added = [], clipboard = { writeText: async path => { copies.push(path); } };
  Object.assign(globalThis, { Element, HTMLButtonElement: Button, MouseEvent, innerWidth: 800, innerHeight: 600,
    document: { activeElement: null, createElement: tag => tag === "button" ? new Button() : new Element() },
    window: { setTimeout: () => 0 },
  });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard } });
  const tree = new Element(), controller = new AbortController();
  globalThis.toastFixture = toastSpy();
  const selection = { offer: path => ({ paths: [path], current: () => true, add: () => added.push(path) }) };
  const menu = projectTreeMenu(tree, selection, controller.signal);
  const [add, copy] = menu.children;
  const notice = globalThis.toastFixture.notice;
  t.after(() => {
    controller.abort();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  });
  return { tree, menu, add, copy, notice, copies, added, clipboard, controller, selection,
    row(path, folder = false) {
      const row = new Button(); row.dataset.path = path; row.ariaExpanded = folder ? "false" : null;
      tree.append(row); return row;
    },
    show(row) { tree.listeners.get("contextmenu")(new MouseEvent(row)); },
  };
}

test("file and folder menus copy the exact project path without adding it to chat", async t => {
  const f = fixture(t);
  const file = f.row("/project/設計 notes/Guide [A].txt"), folder = f.row("/project/設計 notes", true);
  f.show(file); assert.equal(f.add.hidden, false);
  f.copy.onclick(); await setImmediate();
  assert.equal(f.notice.textContent, "Copied project path");
  assert.deepEqual(f.copies, [file.dataset.path]); assert.deepEqual(f.added, []);
  f.show(folder); assert.equal(f.add.hidden, true); assert.equal(document.activeElement, f.copy);
  f.copy.onclick(); await setImmediate();
  assert.deepEqual(f.copies, [file.dataset.path, folder.dataset.path]); assert.deepEqual(f.added, []);
});

test("a removed or hidden context cannot copy or add a path after its menu was opened", async t => {
  const f = fixture(t), row = f.row("/project/private.txt");
  f.show(row); row.hidden = true; f.copy.onclick();
  row.hidden = false; f.show(row); row.remove(); f.add.onclick();
  await setImmediate();
  assert.deepEqual(f.copies, []); assert.deepEqual(f.added, []);
  const second = f.row("/project/second.txt"); f.show(second);
  const stale = f.copy.onclick; f.controller.abort(); stale();
  assert.deepEqual(f.copies, []);
});

test("clipboard denial is reported and choosing the same path again safely retries", async t => {
  const f = fixture(t), row = f.row("/project/a.txt");
  f.clipboard.writeText = async () => { throw new Error("Denied"); };
  f.show(row); f.copy.onclick(); await setImmediate();
  assert.equal(f.notice.textContent, "Copy failed. Try again.");
  f.clipboard.writeText = async value => { f.copies.push(value); };
  f.show(row); f.copy.onclick(); await setImmediate();
  assert.equal(f.notice.textContent, "Copied project path");
  assert.deepEqual(f.copies, [row.dataset.path]);
});

test("late clipboard completion cannot publish feedback in another context or a disposed tree", async t => {
  const f = fixture(t), first = f.row("/project/a.txt"), second = f.row("/project/b.txt");
  let finish;
  f.clipboard.writeText = () => new Promise(resolve => { finish = resolve; });
  f.show(first); f.copy.onclick(); f.show(second);
  finish(); await setImmediate(); assert.equal(f.notice.textContent, "");
  f.copy.onclick(); f.controller.abort(); finish(); await setImmediate();
  assert.equal(f.notice.textContent, ""); assert.equal(f.notice.parent, undefined);
});

test("keyboard context menus keep the existing Add action and skip it for folders", t => {
  const f = fixture(t), file = f.row("/project/a.txt"), folder = f.row("/project/docs", true);
  const show = row => f.tree.listeners.get("keydown")({ target: row, key: "F10", shiftKey: true, preventDefault() {} });
  show(file); assert.equal(document.activeElement, f.add);
  f.menu.onkeydown({ key: "ArrowDown", preventDefault() {} }); assert.equal(document.activeElement, f.copy);
  show(folder); assert.equal(document.activeElement, f.copy);
  f.menu.onkeydown({ key: "ArrowDown", preventDefault() {} }); assert.equal(document.activeElement, f.copy);
});

test("a held menu offer neither acts on nor dismisses a newer target", async t => {
  const f = fixture(t), first = f.row("/project/a.txt"), second = f.row("/project/b.txt");
  f.show(first); const oldAdd = f.add.onclick, oldCopy = f.copy.onclick;
  f.show(second); oldAdd(); oldCopy();
  assert.equal(f.menu.open, true); assert.deepEqual(f.added, []); assert.deepEqual(f.copies, []);
  f.copy.onclick(); await setImmediate(); assert.deepEqual(f.copies, [second.dataset.path]);
});

test("batch menu uses exact captured paths and declines a retired selection even on the same live row", async t => {
  const f = fixture(t), paths = ["/project/b.txt", "/project/a.txt"], row = f.row(paths[0]);
  let current = true;
  f.selection.offer = () => ({ paths, current: () => current, add: () => f.added.push([...paths]) });
  f.show(row); assert.equal(f.add.textContent, "Add 2 references to chat"); assert.equal(f.copy.textContent, "Copy 2 paths");
  current = false; f.add.onclick(); f.copy.onclick(); await setImmediate();
  assert.deepEqual(f.added, []); assert.deepEqual(f.copies, []);
  current = true; f.show(row); f.copy.onclick(); await setImmediate();
  assert.deepEqual(f.copies, [paths.join("\n")]);
  f.show(row); f.add.onclick(); assert.deepEqual(f.added, [paths]);
});
