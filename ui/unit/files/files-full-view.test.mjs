import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { filePaneResize } = await loadSource("files/file-pane-resize.ts");
test("full view disables outer sizing without losing split width and keeps the tree divider usable", t => {
  class Element {
    dataset = {}; hidden = false; values = new Map(); attributes = new Map();
    style = { setProperty: (key, value) => this.values.set(key, value), getPropertyValue: key => this.values.get(key) ?? "" };
    setAttribute(key, value) { this.attributes.set(key, value); }
    getBoundingClientRect() { return { width: this.width ?? 250 }; }
  }
  const root = new Element(), panel = new Element(), sidebar = new Element(), outer = new Element(), inner = new Element(), tree = new Element();
  root.clientWidth = 1400;
  panel.getBoundingClientRect = () => ({ width: panel.dataset.fullView !== undefined ? 1150 : Number.parseFloat(root.values.get("--viewer-width") ?? "600") });
  tree.getBoundingClientRect = () => ({ width: Number.parseFloat(panel.values.get("--files-tree-width") ?? "250") });
  panel.querySelector = id => ({ "#files-resize": outer, "#files-tree-resize": inner, "#project-files": tree })[id];
  globalThis.document = { documentElement: root, getElementById: () => sidebar };
  globalThis.ResizeObserver = class { observe() {} };
  t.after(() => { delete globalThis.document; delete globalThis.ResizeObserver; });
  const resize = filePaneResize(panel);
  const key = value => ({ key: value, preventDefault() {} });
  outer.onkeydown(key("ArrowLeft"));
  const split = root.values.get("--viewer-width");
  panel.dataset.fullView = ""; resize.sync();
  assert.equal(outer.hidden, true); assert.equal(outer.inert, true);
  outer.onkeydown(key("End")); assert.equal(root.values.get("--viewer-width"), split);
  inner.onkeydown(key("ArrowLeft")); assert.equal(panel.values.get("--files-tree-width"), "258px");
  delete panel.dataset.fullView; resize.sync();
  assert.equal(outer.hidden, false); assert.equal(outer.inert, false);
  assert.equal(root.values.get("--viewer-width"), split);
  root.clientWidth = 1000; resize.sync(); assert.equal(root.values.get("--viewer-width"), "430px");
  root.clientWidth = 1400; resize.sync(); assert.equal(root.values.get("--viewer-width"), split);
  panel.dataset.overlay = ""; resize.sync();
  assert.equal(outer.hidden, true); assert.equal(outer.inert, true);
  outer.onkeydown(key("ArrowLeft")); assert.equal(root.values.get("--viewer-width"), split);
  delete panel.dataset.overlay; resize.sync();
  assert.equal(outer.hidden, false);
});
