import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

// Both exports must use the real shared snapshot registry.
const { outputFiles } = await build({
  stdin: { contents: 'export { fileOrigin } from "./files/file-options"; export { openFileButton } from "./files/file-snapshot";',
    resolveDir: fileURLToPath(new URL("../../src/", import.meta.url)) },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { fileOrigin, openFileButton } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

class Element extends EventTarget {
  isConnected = true; children = []; scrolls = 0;
  append(child) { this.children.push(child); child.parentElement = this; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  setAttribute() {}
  focus() { document.activeElement = this; }
  scrollIntoView() { this.scrolls++; }
}
class Details extends Element { open = false; }
function fixture(t) {
  const previous = new Map(["document", "HTMLDetailsElement"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  globalThis.document = { createElement: () => new Element(), activeElement: undefined };
  globalThis.HTMLDetailsElement = Details;
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  const body = new Element(), outer = new Details(), inner = new Details(), unrelated = new Details();
  const file = { name: "Answer.md", text: "Second answer" }, owner = openFileButton(file);
  body.append(outer); outer.append(inner); inner.append(owner); body.append(unrelated);
  const tab = { kind: "snapshot", file, owner }, chat = { body };
  const state = { tab, chat, closed: 0, revealed: 0 };
  const offer = fileOrigin(() => state.tab, () => state.chat, () => { state.closed++; }, () => { state.revealed++; });
  return { body, outer, inner, unrelated, file, owner, tab, chat, state, offer };
}

test("reveals exact sent origin, closes Find first and retains necessary disclosures after native toggles", t => {
  const f = fixture(t), first = openFileButton({ ...f.file, text: "First answer" });
  f.body.append(first);
  f.offer()();
  assert.equal(document.activeElement, f.owner); assert.equal(first.scrolls, 0);
  assert.deepEqual([f.state.closed, f.state.revealed], [1, 1]);
  assert.deepEqual([f.outer.open, f.inner.open, f.unrelated.open], [true, true, false]);
  assert.equal(f.owner.scrolls, 1);
  f.inner.dispatchEvent(new Event("toggle")); f.outer.dispatchEvent(new Event("toggle"));
  assert.equal(f.owner.scrolls, 3); assert.equal(f.state.tab, f.tab);
});

test("no origin offer for project tabs, unsent attachments, detached owners or forged snapshot buttons", t => {
  const f = fixture(t);
  f.state.tab = { kind: "project", path: "/project/Answer.md", project: "project" }; assert.equal(f.offer(), undefined);
  f.state.tab = f.tab; f.state.chat = { body: new Element() }; assert.equal(f.offer(), undefined);
  f.state.chat = f.chat; f.owner.isConnected = false; assert.equal(f.offer(), undefined);
  f.owner.isConnected = true; f.tab.owner = new Element(); f.body.append(f.tab.owner); assert.equal(f.offer(), undefined);
});

test("a stale menu offer never reveals a different tab, chat, snapshot or rebound owner", t => {
  const f = fixture(t), run = f.offer();
  const changes = [
    () => { f.state.tab = { ...f.tab }; },
    () => { f.state.chat = { body: f.body }; },
    () => { f.tab.file = { ...f.file }; },
    () => { f.tab.owner = openFileButton(f.file); },
    () => { f.owner.isConnected = false; },
  ];
  for (const change of changes) {
    change(); run();
    assert.deepEqual([f.state.closed, f.state.revealed, f.owner.scrolls], [0, 0, 0]);
    f.state.tab = f.tab; f.state.chat = f.chat; f.tab.owner = f.owner; f.tab.file = f.file; f.owner.isConnected = true;
  }
});

test("deferred disclosure scroll never steals a newer focus, closed fold or changed chat", t => {
  for (const change of [f => { document.activeElement = f.body; }, f => { f.inner.open = false; }, f => { f.state.chat = undefined; }]) {
    const f = fixture(t); f.offer()(); change(f);
    f.outer.dispatchEvent(new Event("toggle")); assert.equal(f.owner.scrolls, 1);
  }
});

test("repeated navigation through already-open folds does not retain deferred scroll listeners", t => {
  const f = fixture(t); f.outer.open = f.inner.open = true;
  f.offer()(); f.offer()(); assert.equal(f.owner.scrolls, 2);
  f.outer.dispatchEvent(new Event("toggle")); f.inner.dispatchEvent(new Event("toggle"));
  assert.equal(f.owner.scrolls, 2);
});
