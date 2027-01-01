import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { sidebarResize } = await loadSource("shell/sidebar-resize.ts");

function fixture(t, saved = null, blocked = false) {
  class Element {
    hidden = false;
    isConnected = true;
    dataset = {};
    attributes = new Map();
    values = new Map();
    style = { getPropertyValue: key => this.values.get(key) ?? "", setProperty: (key, value) => this.values.set(key, value) };
    setAttribute(key, value) { this.attributes.set(key, value); }
    focus() { document.activeElement = this; }
    closest() { return this.hidden ? this : null; }
    setPointerCapture(id) { this.pointer = id; }
    hasPointerCapture(id) { return this.pointer === id; }
    releasePointerCapture() { this.pointer = undefined; this.onlostpointercapture?.(); }
  }
  const root = new Element(), sidebar = new Element(), handle = new Element(), toggle = new Element(), prompt = new Element();
  root.clientWidth = 1100;
  let observe;
  globalThis.document = { documentElement: root, activeElement: prompt };
  globalThis.HTMLElement = Element;
  globalThis.localStorage = {
    getItem() { if (blocked) throw Error("Unavailable"); return saved; },
    setItem(key, value) { if (blocked) throw Error("Unavailable"); saved = value; },
  };
  globalThis.ResizeObserver = class { constructor(callback) { observe = callback; } observe() {} };
  t.after(() => { for (const key of ["document", "HTMLElement", "localStorage", "ResizeObserver"]) delete globalThis[key]; });
  sidebarResize(sidebar, handle, toggle);
  const key = (key, extras = {}) => {
    let prevented = false;
    handle.onkeydown({ key, preventDefault() { prevented = true; }, stopPropagation() {}, ...extras });
    return prevented;
  };
  const pointer = (action, x, extras = {}) => handle["onpointer" + action]({
    clientX: x, pointerId: 1, button: 0, isPrimary: true, preventDefault() {}, ...extras,
  });
  return { root, sidebar, handle, toggle, prompt, key, pointer, sync: () => observe(),
    width: () => Number(handle.attributes.get("aria-valuenow")), saved: () => saved };
}

test("keyboard grows right, shrinks left, reaches bounds and resets with Enter without moving focus", t => {
  const f = fixture(t);
  f.handle.focus();
  assert.equal(f.width(), 260);
  f.key("ArrowRight"); assert.equal(f.width(), 270);
  f.key("ArrowLeft"); assert.equal(f.width(), 260);
  f.key("Home"); assert.equal(f.width(), 240);
  f.key("ArrowLeft"); assert.equal(f.width(), 240);
  f.key("End"); assert.equal(f.width(), 520);
  f.key("Enter"); assert.equal(f.width(), 260);
  assert.equal(f.saved(), "260");
  assert.equal(document.activeElement, f.handle);
  assert.equal(f.key("ArrowLeft", { isComposing: true }), false);
  assert.equal(f.key("ArrowLeft", { ctrlKey: true }), false);
});

test("temporary viewport limits retain preferred width and hidden handles return focus to toggle", t => {
  const f = fixture(t, "500");
  f.root.clientWidth = 768; f.sync();
  assert.equal(f.width(), 448);
  assert.equal(f.handle.attributes.get("aria-valuemax"), "448");
  assert.equal(f.handle.hidden, false);
  f.root.clientWidth = 769; f.sync();
  assert.equal(f.width(), 449);
  assert.equal(f.handle.hidden, false);
  f.root.clientWidth = 767; f.sync();
  assert.equal(f.handle.hidden, true);
  assert.equal(f.handle.inert, true);
  f.root.clientWidth = 1100; f.sync(); assert.equal(f.width(), 500);
  f.handle.focus(); f.handle.onfocus(); f.sidebar.hidden = true;
  f.handle.onblur(); document.activeElement = null; f.sync();
  assert.equal(f.handle.hidden, true); assert.equal(document.activeElement, f.toggle);
  f.sidebar.hidden = false; f.root.clientWidth = 390; f.sync();
  assert.equal(f.handle.hidden, true);
  f.root.clientWidth = 1100; f.sync(); assert.equal(f.width(), 500);
  assert.equal(f.saved(), "500");
});

test("Escape and pointer cancellation restore preferred width even when drag began viewport-clamped", t => {
  const f = fixture(t, "500");
  f.root.clientWidth = 768; f.sync();
  f.pointer("down", 448); f.pointer("move", 300);
  assert.equal(f.width(), 300);
  f.key("Escape"); assert.equal(f.width(), 448);
  assert.equal(f.saved(), "500"); assert.equal(document.activeElement, f.prompt);
  f.root.clientWidth = 1100; f.sync(); assert.equal(f.width(), 500);
  f.pointer("down", 500); f.pointer("move", 280); f.pointer("cancel", 280);
  assert.equal(f.width(), 500); assert.equal(f.handle.pointer, undefined);
  f.pointer("down", 500); f.pointer("move", 300); f.pointer("up", 300);
  assert.equal(f.saved(), "300"); assert.equal(f.handle.dataset.resizing, undefined);
  f.handle.ondblclick({ preventDefault() {} }); assert.equal(f.width(), 260);
});

test("crossing below the docked boundary cancels a drag without replacing the preferred width", t => {
  const f = fixture(t, "500");
  f.root.clientWidth = 768; f.sync();
  f.pointer("down", 448); f.pointer("move", 300);
  f.root.clientWidth = 767; f.sync();
  assert.equal(f.handle.hidden, true);
  assert.equal(f.handle.inert, true);
  assert.equal(f.handle.pointer, undefined);
  assert.equal(f.handle.dataset.resizing, undefined);
  assert.equal(f.saved(), "500");
  assert.equal(document.activeElement, f.toggle);
  f.pointer("up", 300);
  f.root.clientWidth = 1100; f.sync();
  assert.equal(f.width(), 500);
});

test("storage failures and malformed saved widths cannot prevent resizing", t => {
  const f = fixture(t, "Infinity", true);
  assert.equal(f.width(), 260);
  f.key("End"); assert.equal(f.width(), 520);
  f.pointer("down", 520); f.pointer("move", 300);
  f.sidebar.hidden = true; f.sync();
  f.sidebar.hidden = false; f.sync(); assert.equal(f.width(), 520);
});
