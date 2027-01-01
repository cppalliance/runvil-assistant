import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { filePaneResize } = await loadSource("files/file-pane-resize.ts");

function fixture(t, stored = new Map()) {
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  t.after(() => { if (previousStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = previousStorage; });
  class Element {
    hidden = false;
    dataset = {};
    attributes = new Map();
    values = new Map();
    style = {
      getPropertyValue: name => this.values.get(name) ?? "",
      setProperty: (name, value) => this.values.set(name, value),
    };
    pointer;
    isConnected = true;
    focus() { document.activeElement = this; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    setPointerCapture(pointer) { this.pointer = pointer; }
    hasPointerCapture(pointer) { return this.pointer === pointer; }
    releasePointerCapture() { this.pointer = undefined; this.onlostpointercapture?.(); }
  }
  const root = new Element(), panel = new Element(), tree = new Element();
  const outer = new Element(), inner = new Element(), sidebar = new Element();
  root.clientWidth = 1400;
  sidebar.width = 250;
  sidebar.getBoundingClientRect = () => ({ width: sidebar.hidden ? 0 : sidebar.width });
  panel.getBoundingClientRect = () => ({
    width: panel.hidden ? 0 : panel.dataset.overlay !== undefined ? root.clientWidth : Number.parseFloat(root.values.get("--viewer-width") ?? "600"),
  });
  tree.getBoundingClientRect = () => ({ width: Number.parseFloat(panel.values.get("--files-tree-width") ?? "250") });
  panel.querySelector = id => ({ "#files-resize": outer, "#files-tree-resize": inner, "#project-files": tree })[id];
  let observed;
  globalThis.document = { documentElement: root, getElementById: () => sidebar };
  globalThis.HTMLElement = Element;
  globalThis.ResizeObserver = class {
    constructor(callback) { observed = callback; }
    observe() {}
  };
  t.after(() => { delete globalThis.document; delete globalThis.ResizeObserver; delete globalThis.HTMLElement; });
  const controller = filePaneResize(panel);
  const width = element => Number(element.attributes.get("aria-valuenow"));
  const key = (element, value, extras = {}) => {
    let prevented = false;
    element.onkeydown({ key: value, preventDefault: () => { prevented = true; }, ...extras });
    return prevented;
  };
  const pointer = (element, action, x, extras = {}) => {
    let prevented = false;
    element["onpointer" + action]({ pointerId: 7, clientX: x, button: 0, isPrimary: true,
      preventDefault: () => { prevented = true; }, ...extras });
    return prevented;
  };
  return { root, panel, tree, outer, inner, sidebar, controller, resize: () => {
    observed();
  }, width, key, pointer, stored };
}

test("both separators resize their right pane with keyboard bounds and retain choices after reopen", t => {
  const f = fixture(t);
  assert.equal(f.width(f.outer), 600);
  assert.equal(f.width(f.inner), 250);
  assert.equal(f.key(f.outer, "ArrowLeft"), true);
  assert.equal(f.width(f.outer), 608);
  f.key(f.outer, "ArrowRight", { shiftKey: true });
  assert.equal(f.width(f.outer), 576);
  f.key(f.inner, "Home");
  assert.equal(f.width(f.inner), 200);
  f.key(f.inner, "End");
  assert.equal(f.width(f.inner), 342);
  assert.equal(f.inner.attributes.get("aria-valuetext"), "342 pixels");
  f.panel.hidden = true;
  f.controller.sync();
  f.panel.hidden = false;
  f.controller.sync();
  assert.equal(f.width(f.outer), 576);
  assert.equal(f.width(f.inner), 342);
  assert.equal(f.key(f.outer, "Enter"), true);
  assert.equal(f.width(f.outer), 600);
  assert.equal(f.key(f.outer, "ArrowLeft", { isComposing: true }), false);
});

test("width memory commits completed gestures and preserves clamped preferences on cancellation", t => {
  const stored = new Map([["assistant.files.width", "800"], ["assistant.files.tree-width", "270"]]);
  const f = fixture(t, stored);
  assert.equal(f.width(f.outer), 800);
  f.root.clientWidth = 1000; f.resize();
  assert.equal(f.width(f.outer), 430);
  f.pointer(f.outer, "down", 600); f.pointer(f.outer, "move", 650);
  f.key(f.outer, "ArrowLeft");
  assert.equal(stored.get("assistant.files.width"), "800");
  f.key(f.outer, "Escape");
  f.root.clientWidth = 1400; f.resize();
  assert.equal(f.width(f.outer), 800);
  f.pointer(f.outer, "down", 600); f.pointer(f.outer, "move", 650); f.pointer(f.outer, "up", 650);
  assert.equal(stored.get("assistant.files.width"), "750");
  f.sidebar.focus();
  f.pointer(f.inner, "down", 900); f.pointer(f.inner, "move", 850);
  f.panel.dataset.fullView = ""; f.controller.sync();
  assert.equal(f.inner.pointer, undefined);
  assert.equal(document.activeElement, f.sidebar, "Mode cancellation returns focus before the viewer applies inert policy");
  assert.equal(f.width(f.inner), 270);
  assert.equal(stored.get("assistant.files.tree-width"), "270");
  delete f.panel.dataset.fullView; f.controller.sync();
  f.pointer(f.inner, "down", 900); f.pointer(f.inner, "move", 850);
  f.panel.dataset.overlay = ""; f.controller.sync();
  assert.equal(f.inner.pointer, undefined);
  assert.equal(f.width(f.inner), 270);
  delete f.panel.dataset.overlay; f.controller.sync();
  f.inner.ondblclick();
  assert.equal(stored.get("assistant.files.tree-width"), "250");
  f.key(f.outer, "Enter");
  assert.equal(stored.get("assistant.files.width"), "600");
});

test("invalid or unavailable storage falls back and never overwrites active window memory", t => {
  const f = fixture(t, new Map([["assistant.files.width", "Infinity"], ["assistant.files.tree-width", "-10"]]));
  assert.equal(f.width(f.outer), 600); assert.equal(f.width(f.inner), 250);
  globalThis.localStorage.setItem = () => { throw new Error("Quota"); };
  f.key(f.outer, "ArrowLeft");
  f.panel.hidden = true; f.controller.sync(); f.panel.hidden = false; f.controller.sync();
  assert.equal(f.width(f.outer), 608);
  globalThis.localStorage.setItem = (key, value) => f.stored.set(key, value);
  f.key(f.outer, "ArrowLeft");
  assert.equal(f.stored.get("assistant.files.width"), "616");
});

test("viewport and sidebar changes clamp without forgetting the requested width or creating negative ranges", t => {
  const f = fixture(t);
  f.key(f.outer, "End");
  assert.equal(f.width(f.outer), 830);
  f.root.clientWidth = 1000;
  f.resize();
  assert.equal(f.width(f.outer), 430);
  assert.ok(f.width(f.inner) <= 224);
  f.sidebar.hidden = true;
  f.resize();
  assert.equal(f.width(f.outer), 680);
  f.root.clientWidth = 1400;
  f.resize();
  assert.equal(f.width(f.outer), 830);
  f.root.clientWidth = 320;
  f.panel.dataset.overlay = "";
  f.resize();
  assert.equal(f.width(f.inner), 157);
  f.root.clientWidth = 1400;
  delete f.panel.dataset.overlay;
  f.resize();
  assert.equal(f.width(f.outer), 830);
  assert.equal(f.width(f.inner), 250);
});

test("pointer capture keeps dragging outside the handle and cleans up on cancel, loss and collapse", t => {
  const f = fixture(t);
  assert.equal(f.pointer(f.outer, "down", 800, { button: 2 }), false);
  assert.equal(f.outer.pointer, undefined);
  assert.equal(f.pointer(f.outer, "down", 800), true);
  assert.equal(f.outer.pointer, 7);
  f.pointer(f.outer, "move", 700, { pointerId: 8 });
  assert.equal(f.width(f.outer), 600);
  f.pointer(f.outer, "move", 700);
  assert.equal(f.width(f.outer), 700);
  f.pointer(f.outer, "cancel", 700);
  assert.equal(f.width(f.outer), 600);
  assert.equal(f.outer.pointer, undefined);
  assert.equal(f.outer.dataset.resizing, undefined);
  f.sidebar.focus();
  f.pointer(f.outer, "down", 800);
  assert.equal(document.activeElement, f.outer);
  f.pointer(f.outer, "move", 750);
  assert.equal(f.key(f.outer, "Escape"), true, "Escape cancels the drag before global Stop");
  assert.equal(f.width(f.outer), 600);
  assert.equal(f.outer.pointer, undefined);
  assert.equal(document.activeElement, f.sidebar);
  f.pointer(f.inner, "down", 1100);
  f.pointer(f.inner, "move", 1050);
  assert.equal(f.width(f.inner), 300);
  f.pointer(f.inner, "up", 1050);
  assert.equal(f.inner.pointer, undefined);
  f.pointer(f.outer, "down", 800);
  f.panel.hidden = true;
  f.controller.sync();
  assert.equal(f.outer.pointer, undefined);
  assert.equal(f.outer.dataset.resizing, undefined);
});
