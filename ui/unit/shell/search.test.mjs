import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { searchResults } = await loadSource("shell/search.ts");
class Nodes extends Array { item(index) { return this[index] ?? null; } }
class Node {
  children = new Nodes(); attrs = new Map(); value = ""; textContent = "";
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Nodes(...nodes); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  removeAttribute(key) { this.attrs.delete(key); }
  scrollIntoView() {}
}
function fixture(t, match, previewChanged) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => new Node() } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "document", previous); else delete globalThis.document; });
  const input = new Node(), results = new Node(), empty = new Node(); results.id = "choices";
  return { input, results, empty, populate: searchResults(input, results, empty, match, previewChanged),
    key: key => input.onkeydown({ key, preventDefault() {} }) };
}

test("single and multiple matcher results preserve order, visible captions and first-result keyboard selection", t => {
  const calls = [];
  const f = fixture(t, (entry, query) => query === "none" ? undefined : entry.results);
  f.populate([{ title: "A", choose() {}, results: [
    { title: "Same", detail: "Hidden metadata", caption: "Turn 1 · Identical excerpt", choose: () => calls.push(1) },
    { title: "Same", caption: "Turn 3 · Identical excerpt", choose: () => calls.push(3) },
  ] }, { title: "B", choose() {}, results: { title: "Other", choose: () => calls.push(4) } }]);
  assert.deepEqual(Array.from(f.results.children, node => node.textContent), ["Same", "Same", "Other"]);
  assert.deepEqual(Array.from(f.results.children[0].children, node => node.textContent), ["Turn 1 · Identical excerpt"]);
  f.key("ArrowDown"); f.key("Enter"); assert.deepEqual(calls, [3]);
  f.input.value = "query"; f.input.oninput(); f.key("Enter"); assert.deepEqual(calls, [3, 1]);
  f.input.value = "none"; f.input.oninput(); assert.equal(f.empty.hidden, false);
  f.key("Enter"); assert.deepEqual(calls, [3, 1]);
});

test("default matching and query reset remain unchanged; obsolete, detached and reordered options cannot retarget", t => {
  const calls = [], f = fixture(t);
  const entries = [
    { title: "First", detail: "metadata", choose: () => calls.push("first") },
    { title: "Second", caption: "Not searchable", choose: () => calls.push("second") },
  ];
  f.populate(entries); const [oldFirst, oldSecond] = f.results.children;
  f.input.value = "second"; f.input.oninput();
  oldFirst.onclick(); oldSecond.onpointermove(); assert.deepEqual(calls, []);
  assert.equal(f.input.attrs.get("aria-activedescendant"), "choices-0");
  f.results.children[0].onclick(); assert.deepEqual(calls, ["second"]);
  f.populate(entries, { preserveQuery: true }); assert.equal(f.input.value, "second");
  f.populate(entries); assert.equal(f.input.value, "");
  const [first, second] = f.results.children;
  f.results.children.reverse(); first.onclick(); second.onclick(); second.onpointermove();
  assert.deepEqual(calls, ["second"]);
  f.results.children = new Nodes(); first.onclick(); assert.deepEqual(calls, ["second"]);
  f.populate(entries); const canceled = f.results.children[0];
  f.populate([]); f.populate(entries); canceled.onclick(); assert.deepEqual(calls, ["second"]);
  f.input.value = "metadata"; f.input.oninput(); f.key("Enter"); assert.deepEqual(calls, ["second", "first"]);
  f.input.value = "not searchable"; f.input.oninput(); assert.equal(f.empty.hidden, false);
});

test("highlight reports exact previews without activating or repeating passive pointer motion", t => {
  const notified = [], calls = [];
  const previewA = () => calls.push("preview A"), previewB = () => calls.push("preview B");
  const f = fixture(t, undefined, action => notified.push(action));
  f.populate([
    { title: "A", preview: previewA, choose: () => calls.push("open A") },
    { title: "B", preview: previewB, choose: () => calls.push("open B") },
  ]);
  assert.deepEqual(notified, [previewA]); assert.deepEqual(calls, []);
  f.results.children[0].onpointermove(); assert.deepEqual(notified, [previewA]);
  f.key("ArrowDown"); assert.equal(notified.at(-1), previewB); assert.deepEqual(calls, []);
  f.results.children[1].onpointermove(); f.results.children[1].onpointermove();
  assert.deepEqual(notified, [previewA, previewB]);
  const retained = notified.at(-1), staleOption = f.results.children[1];
  f.populate([{ title: "Replacement", preview: previewA, choose: () => calls.push("replacement") }]);
  staleOption.onpointermove(); assert.equal(notified.at(-1), previewA);
  retained(); assert.deepEqual(calls, ["preview B"], "A retained operation never follows its old result index");
  const count = notified.length; f.key("ArrowDown"); assert.equal(notified.length, count + 1);
  f.input.value = "absent"; f.input.oninput(); assert.equal(notified.at(-1), undefined);
  f.populate([{ title: "Title only", choose: () => calls.push("title") }]);
  assert.equal(notified.at(-1), undefined); f.key("Enter"); assert.deepEqual(calls, ["preview B", "title"]);
  f.populate([]); assert.equal(notified.at(-1), undefined);
});

test("async updates preserve exact keys even when labels collide, and removal does not silently choose another row", t => {
  const f = fixture(t), chosen = [];
  const entry = key => ({ key, title: "Same label", choose: () => chosen.push(key) });
  f.populate([entry("first"), entry("second")]); f.key("ArrowDown");
  f.populate([entry("third"), entry("second"), entry("first")], { preserveQuery: true, preserveActive: true });
  f.key("Enter"); assert.deepEqual(chosen, ["second"]);
  f.populate([entry("third")], { preserveQuery: true, preserveActive: true });
  f.key("Enter"); assert.deepEqual(chosen, ["second"]);
  f.populate([entry("third"), entry("fourth")], { preserveQuery: true, preserveActive: true });
  f.key("Enter"); assert.deepEqual(chosen, ["second"]);
  f.key("ArrowDown"); f.key("Enter"); assert.deepEqual(chosen, ["second", "third"]);
});

test("a removed key stays inactive when it reappears until navigation, a query or a fresh population", t => {
  const f = fixture(t), chosen = [];
  const entry = key => ({ key, title: key, choose: () => chosen.push(key) });
  const preserve = { preserveQuery: true, preserveActive: true };
  const removeAndRestore = () => {
    f.populate([entry("A")]);
    f.populate([entry("B")], preserve);
    f.populate([entry("A"), entry("B")], preserve);
    assert.equal(f.input.attrs.has("aria-activedescendant"), false);
    assert.ok(f.results.children.every(node => node.attrs.get("aria-selected") === "false"));
    f.key("Enter");
  };
  removeAndRestore(); assert.deepEqual(chosen, []);
  f.key("ArrowDown"); f.key("Enter"); assert.deepEqual(chosen, ["A"]);
  removeAndRestore(); assert.deepEqual(chosen, ["A"]);
  f.input.value = "B"; f.input.oninput(); f.key("Enter"); assert.deepEqual(chosen, ["A", "B"]);
  removeAndRestore(); assert.deepEqual(chosen, ["A", "B"]);
  f.populate([entry("A"), entry("B")]); f.key("Enter"); assert.deepEqual(chosen, ["A", "B", "A"]);
});

test("navigation from an inactive recovered list starts at the last result for Up and first for Down", t => {
  const f = fixture(t), chosen = [];
  const entry = key => ({ key, title: key, choose: () => chosen.push(key) });
  const preserve = { preserveQuery: true, preserveActive: true };
  for (const [key, expected] of [["ArrowUp", "C"], ["ArrowDown", "A"]]) {
    f.populate([entry("A")]);
    f.populate([entry("B")], preserve);
    f.populate([entry("A"), entry("B"), entry("C")], preserve);
    assert.equal(f.input.attrs.has("aria-activedescendant"), false);
    f.key("Enter"); assert.equal(chosen.length, 0);
    f.key(key); f.key("Enter"); assert.deepEqual(chosen, [expected]);
    chosen.length = 0;
  }
});
