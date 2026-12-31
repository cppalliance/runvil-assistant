import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { fileTabs } = await loadSource("files/file-tabs.ts");
class Node {
  children = []; hidden = true;
  append(...items) { for (const item of items) { item.parent = this; this.children.push(item); } }
  remove() { this.parent.children = this.parent.children.filter(item => item !== this); }
  replaceChildren() { this.children = []; }
  after(node) { this.menu = node; }
  matches() { return false; }
  contains(node) { return this.children.includes(node); }
  scrollIntoView() {} focus() { document.activeElement = this; }
}
function setup(t) {
  globalThis.document = { createElement: () => new Node() };
  t.after(() => { delete globalThis.document; });
  const root = new Node(), opened = [], closed = [];
  let empty = 0;
  const tabs = fileTabs(root, { activate: tab => opened.push(tab), closed: tab => closed.push(tab), empty: () => { empty++; } });
  return { root, tabs, opened, closed, empty: () => empty };
}
const project = path => ({ kind: "project", project: "one", path });
test("project activation deduplicates identity and retries; close chooses right then left without touching an active sibling", t => {
  const { root, tabs, opened, empty } = setup(t);
  const a = project("/project/a"), b = project("/project/b"), c = project("/project/c");
  tabs.open(a); tabs.open(b); tabs.open(c); tabs.open(b);
  assert.equal(root.children.length, 3); assert.equal(tabs.current(), b);
  root.children[1].children[0].onclick(); assert.equal(opened.length, 5);
  root.children[0].children[1].onclick(); assert.equal(opened.length, 5); assert.equal(tabs.current(), b);
  tabs.close(); assert.equal(tabs.current(), c); tabs.close(); assert.equal(empty(), 1);
  assert.equal(root.hidden, true);
});
test("equal attachment filenames retain separate snapshot identity and pruning never activates another invalid tab", t => {
  const { root, tabs, opened } = setup(t);
  const a = { kind: "snapshot", file: { name: "same.txt", text: "one" }, owner: {} };
  const b = { kind: "snapshot", file: { name: "same.txt", text: "two" }, owner: {} };
  const c = project("/project/c");
  tabs.open(a); tabs.open(b); tabs.open(c); tabs.open(a);
  assert.equal(root.children.length, 3);
  const rebound = { ...a, owner: {} }; tabs.open(rebound); assert.equal(root.children.length, 3);
  const count = opened.length;
  tabs.retain(tab => tab.kind === "project");
  assert.equal(opened.length, count + 1); assert.equal(tabs.current(), c);
  tabs.clear(); assert.equal(tabs.current(), undefined); assert.equal(root.hidden, true);
});

test("batch removal keeps the nearest surviving right neighbor in original order", t => {
  const { tabs } = setup(t);
  const a = { kind: "snapshot", file: { name: "a" }, owner: {} };
  const b = { kind: "snapshot", file: { name: "b" }, owner: {} };
  const c = project("/project/c"), d = project("/project/d");
  tabs.open(a); tabs.open(b); tabs.open(c); tabs.open(d); tabs.open(b);
  tabs.retain(tab => tab.kind === "project"); assert.equal(tabs.current(), c);
});

test("adjacent selection wraps visible order and retains distinct same-name snapshots", t => {
  const { tabs, opened } = setup(t);
  const a = { kind: "snapshot", file: { name: "same.txt", text: "one" }, owner: {} };
  const b = { kind: "snapshot", file: { name: "same.txt", text: "two" }, owner: {} };
  const c = project("/project/same.txt");
  tabs.open(a); tabs.open(b); tabs.open(c);
  const start = opened.length;
  tabs.selectAdjacent("next"); assert.equal(tabs.current(), a);
  tabs.selectAdjacent("next"); assert.equal(tabs.current(), b);
  tabs.selectAdjacent("previous"); assert.equal(tabs.current(), a);
  tabs.selectAdjacent("previous"); assert.equal(tabs.current(), c);
  assert.deepEqual(opened.slice(start), [a, b, a, c]);
});

test("adjacent selection uses surviving tabs and never reloads an only tab or reopens a cleared one", t => {
  const { tabs, opened } = setup(t);
  tabs.selectAdjacent("next"); assert.equal(opened.length, 0);
  const a = project("/project/a"), b = project("/project/b"), c = project("/project/c");
  tabs.open(a); tabs.selectAdjacent("next"); tabs.selectAdjacent("previous");
  assert.equal(opened.length, 1);
  tabs.open(b); tabs.open(c); tabs.close(); assert.equal(tabs.current(), b);
  tabs.selectAdjacent("next"); assert.equal(tabs.current(), a);
  tabs.retain(tab => tab === a); const count = opened.length;
  tabs.selectAdjacent("previous"); assert.equal(opened.length, count);
  tabs.clear(); tabs.selectAdjacent("next"); assert.equal(opened.length, count);
});
