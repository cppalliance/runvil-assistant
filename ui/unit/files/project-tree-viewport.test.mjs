import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { projectTreeViewport } = await loadSource("files/project-tree-viewport.ts");

class Element {
  children = []; parentElement = null; hidden = false; dataset = {}; listeners = new Map();
  style = { setProperty() {} }; classList = { add() {} }; scrollTop = 0; clientHeight = 280; clientWidth = 300;
  ariaExpanded = null; tabIndex = -1; isConnected = true; inert = false; cssHidden = false;
  constructor(tag = "div") { this.tag = tag; }
  get firstElementChild() { return this.children[0] ?? null; }
  get nextElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] ?? null; }
  append(...items) { for (const item of items) this.insertBefore(item, null); }
  insertBefore(item, before) {
    item.remove();
    const index = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(index, 0, item); item.parentElement = this;
  }
  remove() {
    if (!this.parentElement) return;
    for (let parent = this.parentElement; parent; parent = parent.parentElement) {
      if (parent.clampOnRemove) parent.scrollTop = 0;
    }
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
    if (this.contains(document.activeElement)) document.activeElement = null;
  }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  closest(selector) { return (selector === "[inert]" ? this.inert : this.hidden) ? this : this.parentElement?.closest(selector) ?? null; }
  checkVisibility() { return !this.hidden && !this.cssHidden && (!this.parentElement || this.parentElement.checkVisibility()); }
  cloneNode() { return new Element(this.tag); }
  setAttribute(name, value) { this[name] = value; }
  getBoundingClientRect() { return { height: this.className === "tree-notice" ? this.noticeHeight ?? 60 : 28 }; }
  addEventListener(name, listener, options = {}) {
    this.listeners.set(name, listener);
    options.signal?.addEventListener("abort", () => this.listeners.delete(name), { once: true });
  }
  focus() {
    if (this.blockFocus) return;
    document.activeElement = this;
    for (let parent = this; parent; parent = parent.parentElement) parent.listeners.get("focusin")?.({ target: this });
  }
}
function fixture(t, selection) {
  const saved = new Map(["document", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame"]
    .map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const frames = new Map(); let nextFrame = 0, resize;
  Object.assign(globalThis, {
    document: { activeElement: null, createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) },
    ResizeObserver: class { constructor(callback) { resize = callback; } observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: callback => { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: id => frames.delete(id),
  });
  const root = new Element(), controller = new AbortController(), opened = [], expanded = [];
  const view = projectTreeViewport(root, { open: path => opened.push(path), expand: (...args) => expanded.push(args), selection }, controller.signal);
  function elements(parent = root) { return parent.children.flatMap(child => [child, ...elements(child)]); }
  const rows = () => elements().filter(node => node.role === "treeitem");
  function flush() {
    for (let i = 0; frames.size && i < 8; i++) {
      const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback());
    }
    assert.equal(frames.size, 0, "measurement converges");
  }
  t.after(() => {
    controller.abort();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  });
  return { root, view, opened, expanded, controller, elements, rows, flush, resize: () => resize(),
    row: path => rows().find(row => row.dataset.path === path),
    key(key, fields = {}) {
      const event = { key, target: document.activeElement, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...fields };
      root.listeners.get("keydown")?.(event); return event;
    },
  };
}
const file = name => ({ kind: "file", path: "/project/" + name, name });
const folder = (name, expanded, children) => ({ kind: "folder", path: "/project/" + name, name, expanded, children });
const many = count => Array.from({ length: count }, (_, index) => file("d/" + String(index).padStart(4, "0")));

test("selection keys use complete logical files while Enter alone opens the focused preview", t => {
  const chosen = new Set(), choices = []; let all = 0;
  const selection = { active: true, has: path => chosen.has(path),
    choose(path, extend) { choices.push({ path, extend }); chosen.add(path); }, all() { all++; },
  };
  const f = fixture(t, selection), children = many(1000);
  f.view.replace([folder("d", true, children), folder("closed", false, [file("closed/hidden")])]);
  assert.equal(f.view.visibleFiles().length, 1000);
  assert.ok(!f.view.visibleFiles().includes("/project/closed/hidden"));
  f.view.focusFirst(); f.key("ArrowDown"); f.key(" "); f.view.refreshSelection();
  assert.equal(document.activeElement.ariaSelected, "true"); assert.equal(f.root.ariaMultiSelectable, "true");
  assert.deepEqual(f.opened, []);
  f.key("End", { shiftKey: true });
  assert.equal(document.activeElement.dataset.path, "/project/d/0999");
  assert.deepEqual(choices.at(-1), { path: "/project/d/0999", extend: true });
  assert.ok(f.rows().length < 40); assert.equal(f.rows().filter(row => row.tabIndex === 0).length, 1);
  for (const fields of [{ repeat: true }, { isComposing: true }]) {
    f.key("Enter", fields); f.key(" ", fields); f.key("a", { ctrlKey: true, ...fields });
  }
  assert.equal(choices.length, 2); assert.equal(all, 0); assert.deepEqual(f.opened, []);
  f.key("a", { ctrlKey: true }); assert.equal(all, 1);
  f.key("Enter"); assert.deepEqual(f.opened, ["/project/d/0999"]);
  f.view.refreshSelection(); assert.equal(document.activeElement.ariaCurrent, "true");
  assert.equal(selection.has("/project/d/0000"), true);
  selection.active = false; f.view.refreshSelection();
  assert.equal(f.root.ariaMultiSelectable, null); assert.equal(document.activeElement.ariaSelected, "true");
});

test("ten thousand logical rows mount a bounded nested range; End/Home and offscreen control preserve exact order", t => {
  const f = fixture(t), children = many(10000);
  f.view.replace([folder("d", true, children)]); f.flush();
  assert.ok(f.rows().length < 40);
  f.view.focusFirst(); f.key("End");
  assert.equal(document.activeElement.dataset.path, "/project/d/9999");
  assert.equal(document.activeElement.ariaPosInSet, "10000");
  assert.equal(document.activeElement.ariaSetSize, "10000");
  assert.equal(document.activeElement.ariaLevel, "2");
  assert.equal(document.activeElement.parentElement.role, "group");
  assert.ok(f.rows().length < 40);
  f.root.scrollTop = 0; f.root.listeners.get("scroll")(); f.flush();
  const outside = new Element(); outside.focus();
  const restored = f.view.control();
  assert.equal(f.root.scrollTop, 0); assert.equal(document.activeElement, outside);
  assert.equal(restored.dataset.path, "/project/d/9999");
  assert.equal(f.rows().filter(row => row.tabIndex === 0).length, 1);
  restored.focus(); f.key("Home"); assert.equal(document.activeElement.dataset.path, "/project/d");
  f.key("ArrowDown"); assert.equal(document.activeElement.dataset.path, "/project/d/0000");
  f.key("ArrowUp"); assert.equal(document.activeElement.dataset.path, "/project/d");
  assert.deepEqual(f.opened, []); assert.deepEqual(f.expanded, []);
});

test("selection survives collapse, but focusFile refuses collapsed or missing paths without mutation", t => {
  const f = fixture(t), children = many(1000);
  f.view.replace([folder("d", true, children)]); f.view.focusFile("/project/d/0999");
  assert.equal(document.activeElement.ariaSelected, "true");
  f.view.replace([folder("d", false, children)]); f.flush();
  assert.equal(document.activeElement.dataset.path, "/project/d");
  const before = f.root.scrollTop;
  assert.equal(f.view.focusFile("/project/d/0999"), false);
  assert.equal(f.view.focusFile("/project/missing"), false);
  assert.equal(f.root.scrollTop, before); assert.deepEqual(f.opened, []);
  f.view.replace([folder("d", true, children)]);
  assert.equal(f.view.focusFile("/project/d/0999"), true);
  assert.equal(document.activeElement.ariaSelected, "true");
  f.view.replace([folder("d", false, [])]);
  f.view.replace([folder("d", true, children)]); f.key("End");
  assert.equal(document.activeElement.ariaSelected, "false", "removed identity is not selected on recreation");
});

test("collapse chooses the nearest visible ancestor only while the tree owns focus", t => {
  const f = fixture(t), leaf = file("outer/inner/x");
  const inner = folder("outer/inner", true, [leaf]);
  f.view.replace([folder("outer", true, [inner])]); f.view.focusFile(leaf.path);
  f.view.replace([folder("outer", false, [inner])]);
  assert.equal(document.activeElement.dataset.path, "/project/outer");
  f.view.replace([folder("outer", true, [inner])]); f.view.focusFile(leaf.path);
  const outside = new Element(); outside.focus();
  f.view.replace([folder("outer", false, [inner])]);
  assert.equal(document.activeElement, outside); assert.equal(f.view.control().dataset.path, "/project/outer");
});

test("filter hiding preserves selection, scroll and restoration without focusing or activating", t => {
  const f = fixture(t), nodes = [folder("d", true, many(1000))];
  f.view.replace(nodes); f.view.focusFile("/project/d/0999");
  const selected = document.activeElement, position = f.root.scrollTop, outside = new Element();
  outside.focus(); f.root.hidden = true;
  assert.equal(f.view.focusFirst(), false); assert.equal(f.view.focusFile("/project/d/0001"), false);
  assert.equal(f.view.control(), undefined); f.view.replace(nodes);
  assert.equal(document.activeElement, outside); assert.equal(f.root.scrollTop, position);
  f.root.hidden = false;
  assert.equal(f.view.control(), selected); assert.equal(selected.ariaSelected, "true");
  assert.deepEqual(f.opened, []); assert.deepEqual(f.expanded, []);
});

test("Retry navigates with paths but keeps separate identity and expires with its exact notice", t => {
  const f = fixture(t); let attempts = 0;
  const retry = { kind: "notice", id: "/project/a", tone: "error", message: "Unavailable", retry: () => attempts++ };
  const child = file("a");
  f.view.replace([retry, child]); f.flush(); f.view.focusFirst();
  const button = document.activeElement, stale = button.onclick;
  assert.equal(button.textContent, "Retry loading files");
  f.key("ArrowDown"); assert.equal(document.activeElement.dataset.path, child.path);
  f.key("ArrowUp"); assert.equal(document.activeElement, button);
  f.key("ArrowRight"); assert.deepEqual(f.expanded, []);
  f.view.replace([child]); assert.equal(document.activeElement.dataset.path, child.path);
  stale(); assert.equal(attempts, 0);
  f.view.replace([{ ...retry, message: "New failure" }, child]);
  stale(); assert.equal(attempts, 0);
  f.view.focusFirst(); document.activeElement.onclick({ detail: 0 }); assert.equal(attempts, 1);
  const latest = document.activeElement.onclick; f.controller.abort(); latest();
  assert.equal(attempts, 1); assert.equal(f.view.control(), undefined); assert.equal(f.view.focusFile(child.path), false);
});

test("nested Retry falls back to its folder; loading is busy, measured and does not implicitly expand", t => {
  const f = fixture(t);
  const notice = { kind: "notice", id: "load", tone: "loading", message: "Loading directory entries…" };
  f.view.replace([folder("d", true, [notice])]); f.flush();
  assert.equal(f.row("/project/d").nextElementSibling.ariaBusy, "true");
  assert.deepEqual(f.expanded, []);
  const retry = { kind: "notice", id: "retry", tone: "error", message: "Long error", retry() {} };
  f.view.replace([folder("d", true, [retry])]); f.view.focusFirst(); f.key("ArrowRight");
  assert.equal(document.activeElement.textContent, "Retry loading files");
  f.view.replace([folder("d", true, [])]); assert.equal(document.activeElement.dataset.path, "/project/d");
  assert.equal(f.row("/project/d").nextElementSibling.ariaBusy, "false");
});

test("variable-height notices update spacers and resize without losing the scroll anchor", t => {
  const f = fixture(t), notice = { kind: "notice", id: "error", tone: "error", message: "Wrap at narrow widths" };
  f.view.replace([notice, ...many(1000)]); f.flush();
  const entry = f.elements().find(node => node.className === "tree-notice");
  f.root.scrollTop = 80; entry.noticeHeight = 140; f.resize(); f.flush();
  assert.equal(f.root.scrollTop, 160, "same logical first row and offset survive the notice growing");
  f.root.clientWidth = 180; entry.noticeHeight = 200; f.resize(); f.flush();
  assert.equal(f.root.scrollTop, 220);
  assert.ok(f.rows().length < 50);
});

test("expansion captures intended state; native activation blocks held keys and composition", t => {
  const f = fixture(t), child = file("d/x");
  f.view.replace([folder("d", false, [child])]); f.view.focusFirst();
  const stale = document.activeElement.onclick;
  f.key("ArrowRight"); assert.deepEqual(f.expanded, [["/project/d", true]]);
  f.view.replace([folder("d", true, [child])]); stale({ detail: 0 });
  assert.equal(f.expanded.length, 1);
  f.key("ArrowRight"); assert.equal(document.activeElement.dataset.path, child.path);
  assert.equal(f.key("Enter", { repeat: true }).prevented, true);
  assert.equal(f.key(" ", { isComposing: true }).prevented, true);
  assert.deepEqual(f.opened, []);
  document.activeElement.onclick({ detail: 0 }); assert.deepEqual(f.opened, [child.path]);
  f.key("ArrowLeft"); assert.equal(document.activeElement.dataset.path, "/project/d");
  f.key("ArrowLeft"); assert.deepEqual(f.expanded.at(-1), ["/project/d", false]);
});

test("replacing a folder with a file retires the old control and its captured activation", t => {
  const f = fixture(t);
  f.view.replace([folder("same", false, [])]); f.view.focusFirst();
  const old = document.activeElement, stale = old.onclick;
  f.view.replace([file("same")]);
  assert.notEqual(document.activeElement, old);
  assert.equal(document.activeElement.ariaExpanded, null);
  stale({ detail: 0 }); assert.deepEqual(f.expanded, []); assert.deepEqual(f.opened, []);
  document.activeElement.onclick({ detail: 0 }); assert.deepEqual(f.opened, ["/project/same"]);
});

for (const unavailable of ["hidden", "cssHidden", "inert", "detached", "blocked focus"]) {
  test("unavailable viewport preserves selection, roving control and scroll: " + unavailable, t => {
    const f = fixture(t);
    f.view.replace([folder("d", true, many(1000))]); f.view.focusFile("/project/d/0999");
    f.root.scrollTop = 0; f.root.listeners.get("scroll")(); f.flush();
    const selected = f.view.control(), target = f.row("/project/d/0000"), scroll = f.root.scrollTop, outside = new Element(); outside.focus();
    if (unavailable === "detached") f.root.isConnected = false;
    else if (unavailable === "blocked focus") target.blockFocus = true;
    else f.root[unavailable] = true;
    assert.equal(f.view.focusFile("/project/d/0000"), false);
    assert.equal(document.activeElement, outside); assert.equal(f.root.scrollTop, scroll);
    if (unavailable !== "blocked focus") assert.equal(f.view.control(), undefined);
    f.root.hidden = f.root.cssHidden = f.root.inert = false; f.root.isConnected = true; target.blockFocus = false;
    assert.equal(f.view.control(), selected); assert.equal(selected.ariaSelected, "true");
    assert.equal(target.ariaSelected, "false");
    assert.deepEqual(f.opened, []); assert.deepEqual(f.expanded, []);
  });
}


test("transient DOM removal cannot clamp a requested keyboard or wheel scroll offset", t => {
  const f = fixture(t);
  f.view.replace([folder("d", true, many(10000))]); f.view.focusFirst();
  f.root.clampOnRemove = true;
  f.key("End");
  assert.equal(document.activeElement.dataset.path, "/project/d/9999");
  assert.ok(f.root.scrollTop > 200000);
  f.root.scrollTop = 140000; f.root.listeners.get("scroll")(); f.flush();
  assert.equal(f.root.scrollTop, 140000);
});
