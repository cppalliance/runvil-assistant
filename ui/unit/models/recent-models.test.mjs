import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { recentModels } = await loadSource("models/recent-models.ts");
const key = "assistant.recentModels";
class Node {
  children = []; textContent = ""; listeners = {}; attrs = new Map();
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attrs.set(name, value); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  querySelector(name) { return name === "button" ? this.children[0] : undefined; }
  focus() {}
  showPopover() {}
  hidePopover() {}
}
function setup(t, initial = null) {
  const prior = ["document", "localStorage"].map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  let value = initial, writes = 0;
  const storage = {
    getItem(name) { assert.equal(name, key); return value; },
    setItem(name, next) { assert.equal(name, key); value = next; writes++; },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  globalThis.document = { createElement: () => new Node() };
  t.after(() => ["document", "localStorage"].forEach((name, index) => {
    if (prior[index]) Object.defineProperty(globalThis, name, prior[index]); else delete globalThis[name];
  }));
  const chosen = [], checked = [];
  const supported = new Set();
  function create(current = { model: "current/model", level: null, alternatives: [] }) {
    const list = new Node(), menu = new Node(), title = new Node(), prompt = new Node();
    prompt.value = "Untouched draft";
    menu.querySelector = name => name === "div" ? list : title;
    const history = recentModels(menu, prompt, (model, level) => {
      checked.push([model, level]); return supported.has(model + "/" + level);
    }, (...choice) => chosen.push(choice), () => current);
    const rows = () => list.children.map(row => row.children.slice(1).map(node => node.textContent).join(" "));
    return { history, rows, list, prompt };
  }
  return { create, chosen, checked, supported, storage, read: () => JSON.parse(value), writes: () => writes };
}

test("selected and successful histories reload independently with recency, caps and detached selector snapshots", t => {
  const f = setup(t), first = f.create();
  for (let i = 0; i < 7; i++) first.history.selected("provider/" + i);
  first.history.selected("provider/3");
  for (let i = 0; i < 32; i++) first.history.used("used/" + i, null);
  first.history.used("used/10", null);
  assert.deepEqual(first.history.selectors(), ["provider/3", "provider/6", "provider/5", "provider/4", "provider/2"]);
  first.history.selectors().splice(0);
  const saved = f.read();
  assert.equal(saved.used.length, 30);
  assert.deepEqual(saved.used.slice(0, 3), ["used/10", "used/31", "used/30"].map(model => ({ model, level: null })));
  const writes = f.writes(), restored = f.create();
  assert.equal(f.writes(), writes);
  assert.deepEqual(restored.history.selectors(), saved.selected);
  restored.history.open();
  assert.deepEqual(restored.rows(), ["used/10", "used/31", "used/30"]);
  assert.equal(restored.prompt.value, "Untouched draft");
  assert.deepEqual(f.chosen, []);
  restored.history.selected("provider/new");
  assert.deepEqual(f.read().used, saved.used);
});

test("cached effort pairs need fresh support and are checked again at selection", t => {
  const f = setup(t, JSON.stringify({ selected: ["old/model"], used: [
    { model: "old/model", level: "high" }, { model: "old/model", level: "low" },
  ] }));
  const current = { model: "current/model", level: null, alternatives: ["old/model"] };
  const { history, rows, list } = f.create(current);
  assert.deepEqual(f.checked, []);
  history.open();
  assert.deepEqual(rows(), ["current/model", "old/model"]);
  f.supported.add("old/model/high");
  history.open();
  assert.deepEqual(rows(), ["old/model High", "current/model"]);
  const stale = list.children[0];
  f.supported.clear(); stale.onclick();
  assert.deepEqual(f.chosen, []);
  history.open(); list.children[1].onclick();
  assert.deepEqual(f.chosen, [["old/model", null]]);
  assert.equal(current.model, "current/model");
});

test("malformed and oversized top-level caches restore nothing", t => {
  const f = setup(t);
  for (const raw of ["{", "null", "[]", "{}", '{"selected":{},"used":[]}', JSON.stringify({
    selected: ["discard/model"], used: [], padding: "x".repeat(65_536),
  })]) {
    f.storage.getItem = () => raw;
    const { history, rows } = f.create();
    assert.deepEqual(history.selectors(), []);
    history.open(); assert.deepEqual(rows(), ["current/model"]);
  }
  assert.deepEqual(f.chosen, []);
  assert.equal(f.writes(), 0);
});

test("cache entries are bounded, deduplicated and capped in stored newest-first order", t => {
  const selected = [null, 3, "", "x".repeat(1025), "same", "same", ...Array.from({ length: 8 }, (_, i) => "model/" + i)];
  const used = [null, {}, { model: "", level: null }, { model: "x".repeat(1025), level: null },
    { model: "long/effort", level: "x".repeat(65) }, { model: "missing/effort" },
    { model: "same", level: "high" }, { model: "same", level: "high" }, { model: "same", level: "low" },
    ...Array.from({ length: 35 }, (_, i) => ({ model: "used/" + i, level: null }))];
  const f = setup(t, JSON.stringify({ selected, used })), { history } = f.create();
  assert.deepEqual(history.selectors(), ["same", "model/0", "model/1", "model/2", "model/3"]);
  history.selected("same");
  assert.equal(f.read().used.length, 30);
  assert.deepEqual(f.read().used.slice(0, 3), [
    { model: "same", level: "high" }, { model: "same", level: "low" }, { model: "used/0", level: null },
  ]);
  const before = f.read();
  history.selected("x".repeat(1025)); history.used("valid/model", "x".repeat(65));
  assert.deepEqual(f.read(), before);
  history.used("same", "low");
  assert.deepEqual(f.read().used[0], { model: "same", level: "low" });
});

test("throwing storage access, reads and writes leave runtime history usable", t => {
  const f = setup(t);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
  const first = f.create();
  first.history.selected("selected/one"); first.history.used("used/one", null);
  assert.deepEqual(first.history.selectors(), ["selected/one"]);
  first.history.open(); assert.deepEqual(first.rows(), ["used/one", "current/model"]);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem() { throw new Error("blocked read"); }, setItem() { throw new Error("full"); },
  } });
  const second = f.create();
  second.history.selected("selected/two"); second.history.used("used/two", null);
  assert.deepEqual(second.history.selectors(), ["selected/two"]);
  second.history.open(); assert.deepEqual(second.rows(), ["used/two", "current/model"]);
  assert.deepEqual(f.chosen, []);
});
