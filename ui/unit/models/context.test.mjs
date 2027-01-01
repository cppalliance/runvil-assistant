import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { contextMeter, reportedUsage } = await loadSource("models/context.ts");

function setup(t, stored = null, broken = false) {
  const prior = new Map(["document", "localStorage"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = new Map(stored === null ? [] : [["assistant.contextUsage", stored]]);
  const listeners = {};
  const parts = Object.fromEntries([".gauge", "circle:last-child", ".usage", ".counts"].map(name => [name, {
    textContent: "", attributes: new Map(), setAttribute(key, value) { this.attributes.set(key, value); },
  }]));
  const element = { hidden: false, querySelector: name => parts[name], matches: () => false,
    classList: { add() {}, remove() {} }, addEventListener: (name, callback) => { listeners[name] = callback; } };
  globalThis.document = { addEventListener() {} };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem(key) { if (broken) throw Error("Storage unavailable"); return values.get(key) ?? null; },
    setItem(key, value) { if (broken) throw Error("Storage unavailable"); values.set(key, value); },
  } });
  t.after(() => { for (const [name, descriptor] of prior) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  const visibility = { checked: true };
  const show = contextMeter(element, visibility);
  const toggle = value => { visibility.checked = value; visibility.onchange(); };
  return { element, visibility, show, toggle, values, parts };
}

test("context display defaults off and same-object toggles expose authoritative reports", t => {
  const f = setup(t);
  assert.equal(f.visibility.checked, false);
  assert.equal(f.element.hidden, true);
  const zero = { model: "one", used: 0, limit: 1000 };
  f.show(zero); assert.equal(f.element.hidden, true);
  f.toggle(true); assert.equal(f.element.hidden, false);
  assert.equal(f.parts[".gauge"].attributes.get("aria-label"), "Context usage: 0%");
  f.toggle(false); f.show(zero); assert.equal(f.element.hidden, true);
  f.show({ model: "one", used: 500, limit: 1000 });
  f.toggle(true); assert.equal(f.parts[".usage"].textContent, "50% full");
  f.toggle(false); f.show(undefined); f.toggle(true);
  assert.equal(f.element.hidden, true, "Unknown report clears older hidden state");
  assert.deepEqual([...f.values], [["assistant.contextUsage", "true"]]);
  const restored = { checked: false };
  contextMeter(f.element, restored);
  assert.equal(restored.checked, true);
});

test("only stored literal true enables context and storage failure leaves current-window choice usable", async t => {
  for (const stored of [null, "false", "TRUE", "1", "{}", "true"]) {
    await t.test(String(stored), child => {
      const f = setup(child, stored);
      assert.equal(f.visibility.checked, stored === "true");
      assert.equal(f.element.hidden, true, "No report is fabricated on restore");
    });
  }
  const f = setup(t, "true", true);
  assert.equal(f.visibility.checked, false);
  f.show({ model: "one", used: 20, limit: 100 });
  f.toggle(true); assert.equal(f.element.hidden, false);
  f.toggle(false); assert.equal(f.element.hidden, true);
});

test("usage decoding is independent of display policy and preserves unknown reports", () => {
  assert.equal(reportedUsage("one", { tokens: null, window: 100 }), undefined);
  assert.equal(reportedUsage("one", { tokens: 1, window: null }), undefined);
  assert.deepEqual(reportedUsage("one", { tokens: 0, window: 100 }), { model: "one", used: 0, limit: 100 });
});
