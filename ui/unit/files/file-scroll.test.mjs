import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { fileScroll } = await loadSource("files/file-scroll.ts");

function fixture(t) {
  const saved = new Map(["requestAnimationFrame", "cancelAnimationFrame"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const frames = new Map(); let next = 0;
  globalThis.requestAnimationFrame = callback => { frames.set(++next, callback); return next; };
  globalThis.cancelAnimationFrame = key => frames.delete(key);
  t.after(() => { for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  } });
  const pane = () => ({
    scrollLeft: 0, scrollTop: 0, visible: true, limit: 10000,
    checkVisibility() { return this.visible; },
    scrollTo(left, top) { this.scrollLeft = left; this.scrollTop = Math.min(this.limit, top); },
    addEventListener(_, callback) { this.scrolled = callback; },
  });
  const source = pane(), preview = pane(), state = { rich: false };
  const memory = fileScroll(source, preview, () => state.tab);
  const render = memory.render(file => {
    source.scrollTo(0, 0); preview.scrollTo(0, 0);
    source.visible = !!file && !state.rich; preview.visible = !!file && state.rich;
  });
  const show = tab => {
    state.tab = tab;
    render(tab.kind === "snapshot" ? tab.file : { name: tab.path, text: "fresh content" }, tab.path);
  };
  const flush = () => { for (const [id, callback] of frames) { frames.delete(id); callback(); } };
  return { source, preview, state, render, show, flush, view: memory.view };
}
const snapshot = text => ({ kind: "snapshot", file: { name: "same.txt", text } });
const project = (path, id = "project") => ({ kind: "project", project: id, path });

test("same-name snapshot tabs retain independent offsets without sharing bytes or retaining filename identity", t => {
  const f = fixture(t), a = snapshot("first"), b = snapshot("second");
  f.show(a); f.source.scrollTo(17, 800);
  f.show(b); f.source.scrollTo(29, 400);
  f.show(a); f.flush();
  assert.deepEqual([f.source.scrollLeft, f.source.scrollTop], [17, 800]);
  f.show(b); f.flush(); assert.equal(f.source.scrollTop, 400);
  f.show(snapshot("replacement")); f.flush(); assert.equal(f.source.scrollTop, 0);
});

test("fresh project reads restore bounded offsets and browser clamping handles shorter content", t => {
  const f = fixture(t);
  f.show(project("a")); f.source.scrollTo(45, 900);
  f.show(project("b")); f.source.scrollTo(0, 300);
  f.render(); // Loading or a read error releases the displayed key.
  f.source.limit = 150;
  f.show(project("a")); f.flush();
  assert.equal(f.source.scrollTop, 150); assert.equal(f.source.scrollLeft, 45);
  f.show(project("a", "different project")); f.flush(); assert.equal(f.source.scrollTop, 0);
  f.source.limit = 10000;
  f.show(project("oldest")); f.source.scrollTo(0, 700);
  for (let i = 0; i < 51; i++) f.show(project(String(i)));
  f.show(project("oldest")); f.flush(); assert.equal(f.source.scrollTop, 0);
});

test("loading, errors and rapid tab switches cannot apply or overwrite a pending restoration", t => {
  const f = fixture(t), a = snapshot("a"), b = snapshot("b");
  f.show(a); f.source.scrollTo(0, 800); f.show(b);
  f.show(a); f.render(); f.flush(); assert.equal(f.source.scrollTop, 0);
  f.show(a); f.show(b); f.flush(); assert.equal(f.source.scrollTop, 0);
  f.show(a); f.flush(); assert.equal(f.source.scrollTop, 800);
  f.state.tab = project("new");
  f.render({ name: "old", text: "stale" }, "old"); f.flush();
  f.source.scrollTo(0, 999);
  f.show(project("new")); f.flush(); assert.equal(f.source.scrollTop, 0);
});

test("source and rendered positions remain separate and live Find scrolling is retained", t => {
  const f = fixture(t), a = snapshot("markdown"), b = snapshot("other");
  f.show(a); f.source.scrollTo(12, 500); f.source.scrolled();
  f.show(b); f.state.rich = true; f.show(a); f.flush();
  assert.equal(f.preview.scrollTop, 0);
  f.preview.scrollTo(0, 900); f.preview.scrolled();
  f.show(b); f.state.rich = false; f.show(a); f.flush();
  assert.equal(f.source.scrollTop, 500);
  f.source.scrollTo(0, 1300); f.source.scrolled(); // Find or Go to line.
  f.show(b); f.show(a); f.flush(); assert.equal(f.source.scrollTop, 1300);
  f.show(b); f.state.rich = true; f.show(a); f.flush(); assert.equal(f.preview.scrollTop, 900);
});

test("same-file view changes capture before hiding and ignore reset events until restored", t => {
  const f = fixture(t), a = snapshot("markdown");
  f.show(a); f.source.scrollTo(20, 850);
  const toggle = () => f.view(() => {
    f.source.visible = !f.source.visible; f.preview.visible = !f.preview.visible;
    f.source.scrollTo(0, 0); f.preview.scrollTo(0, 0);
    f.source.scrolled(); f.preview.scrolled();
  });
  toggle(); f.flush(); f.preview.scrollTo(0, 650);
  toggle(); f.source.scrolled(); f.flush();
  assert.deepEqual([f.source.scrollLeft, f.source.scrollTop], [20, 850]);
  toggle(); f.preview.scrolled(); f.flush(); assert.equal(f.preview.scrollTop, 650);
});
