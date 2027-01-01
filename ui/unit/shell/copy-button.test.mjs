import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";
import { installMarkdownDOM } from "../transcript/markdown-typography-dom.mjs";
const { copyButton } = await loadSource("shell/clipboard.ts");
let writes, timers, cleared;
beforeEach(t => {
  installMarkdownDOM(t);
  writes = []; timers = new Map(); cleared = [];
  const previous = new Map(["navigator", "window", "clearTimeout"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  let next = 0;
  for (const [name, value] of Object.entries({
    navigator: { clipboard: { writeText: async text => { writes.push(text); } } },
    window: { setTimeout: callback => { timers.set(++next, callback); return next; } },
    clearTimeout: id => { cleared.push(id); timers.delete(id); },
  })) Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
});
const settle = () => new Promise(resolve => setImmediate(resolve));
test("literal and lazy empty strings write exactly, and preparation is lazy", async () => {
  let calls = 0;
  const direct = copyButton("literal", "Copy"), lazy = copyButton(() => { calls++; return ""; }, "Copy empty");
  assert.equal(calls, 0);
  direct.onclick(); lazy.onclick(); await settle();
  assert.equal(calls, 1); assert.deepEqual(writes, ["literal", ""]);
  assert.equal(lazy.title, "Copied");
});
test("refusal persists and silent cancellation leaves feedback and reset timer untouched", async () => {
  let value = "first";
  const button = copyButton(() => value, "Copy table");
  button.onclick(); await settle();
  const reset = [...timers.values()][0], clearedBefore = cleared.length;
  value = undefined; button.onclick(); await settle();
  assert.deepEqual(writes, ["first"]); assert.equal(button.title, "Copied");
  assert.equal(cleared.length, clearedBefore); assert.equal([...timers.values()][0], reset);
  reset(); assert.equal(button.title, "Copy table");
  value = { unavailable: "Table exceeds the limit" }; button.onclick(); await settle();
  assert.deepEqual(writes, ["first"]); assert.equal(button.title, value.unavailable);
  assert.match(button.textContent, /exceeds the limit/); assert.equal(timers.size, 0);
});
test("thrown preparation and denied clipboard release busy for explicit retry", async () => {
  let throws = true;
  const button = copyButton(() => { if (throws) throw Error("Preparation"); return "same snapshot"; }, "Copy");
  button.onclick(); await settle();
  assert.equal(button.title, "Copy failed"); assert.deepEqual(writes, []);
  throws = false; navigator.clipboard.writeText = async () => { throw Error("Denied"); };
  button.onclick(); await settle(); assert.equal(button.title, "Copy failed");
  navigator.clipboard.writeText = async text => { writes.push(text); };
  button.onclick(); await settle(); assert.deepEqual(writes, ["same snapshot"]); assert.equal(button.title, "Copied");
});
test("reentrant clicks and pending writes cannot reenter preparation; late feedback stays on its button", async () => {
  let calls = 0, finish;
  navigator.clipboard.writeText = text => { writes.push(text); return new Promise(resolve => { finish = resolve; }); };
  const button = copyButton(() => { calls++; button.onclick(); return "old table"; }, "Copy old");
  button.onclick(); button.onclick();
  assert.equal(calls, 1); assert.deepEqual(writes, ["old table"]);
  const newer = copyButton("new table", "Copy new");
  finish(); await settle();
  assert.equal(button.title, "Copied"); assert.equal(newer.title, "Copy new");
});
