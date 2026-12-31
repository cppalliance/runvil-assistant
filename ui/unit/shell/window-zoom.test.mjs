import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";

const { windowZoom } = await loadSource("shell/window-zoom.ts");

function fixture(t, native = true) {
  const pending = [], calls = [], retry = {}, reset = {};
  const notice = { hidden: true, querySelector: selector => selector === "[data-zoom-retry]" ? retry : reset };
  globalThis.isTauri = native;
  globalThis.window = { __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke(command, args) {
      assert.equal(command, "plugin:webview|set_webview_zoom");
      assert.equal(args.label, "main");
      calls.push(args.value);
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
  } };
  t.after(() => { delete globalThis.window; delete globalThis.isTauri; });
  const zoom = windowZoom(notice);
  return {
    zoom, notice, calls, retry: () => retry.onclick(), reset: () => reset.onclick(),
    async finish(fail = false) {
      const operation = pending.shift();
      assert.ok(operation, "an operation must be pending");
      if (fail) operation.reject(new Error("native operation failed"));
      else operation.resolve();
      await setImmediate();
    },
  };
}

function key(overrides = {}) {
  return {
    key: "=", code: "Equal", ctrlKey: true, metaKey: false, altKey: false,
    shiftKey: false, isComposing: false, defaultPrevented: false,
    getModifierState: () => false,
    preventDefault() { this.defaultPrevented = true; },
    ...overrides,
  };
}

test("startup confirms native reset, failed changes keep confirmed scale and offer retry/reset", async t => {
  const f = fixture(t);
  assert.deepEqual(f.calls, [1]);
  assert.equal(f.zoom.percent, null);
  assert.equal(f.zoom.canIncrease, false);
  f.zoom.step(1);
  assert.deepEqual(f.calls, [1]);
  await f.finish(true);
  assert.equal(f.notice.hidden, false);
  assert.equal(f.zoom.percent, null);
  f.retry(); await f.finish();
  assert.equal(f.zoom.percent, 100);
  assert.equal(f.notice.hidden, true);
  f.zoom.step(1);
  assert.equal(f.zoom.percent, 100);
  await f.finish(true);
  assert.equal(f.zoom.percent, 100);
  assert.equal(f.notice.hidden, false);
  f.retry(); await f.finish();
  assert.equal(f.zoom.percent, 110);
  f.zoom.step(-1); await f.finish(true);
  f.reset(); await f.finish();
  assert.equal(f.zoom.percent, 100);
  assert.deepEqual(f.calls, [1, 1, 1.1, 1.1, 1, 1]);
});

test("rapid steps serialize the latest target and obsolete failure cannot replace recovery", async t => {
  const f = fixture(t);
  await f.finish();
  const confirmed = [];
  f.zoom.onChange(() => confirmed.push(f.zoom.percent));
  f.zoom.step(1); f.zoom.step(1); f.zoom.step(1);
  assert.deepEqual(f.calls, [1, 1.1]);
  assert.equal(f.zoom.percent, 100);
  await f.finish(true);
  assert.deepEqual(f.calls, [1, 1.1, 1.3]);
  assert.equal(f.notice.hidden, true);
  await f.finish();
  assert.equal(f.zoom.percent, 130);
  assert.equal(f.notice.hidden, true);
  assert.equal(confirmed.at(-1), 130);
  f.zoom.step(1); f.zoom.reset();
  await f.finish();
  assert.equal(f.zoom.percent, 140);
  assert.deepEqual(f.calls.slice(-2), [1.4, 1]);
  await f.finish();
  assert.equal(f.zoom.percent, 100);
});

test("bounds disable directions, ignore excess steps, and recover after a failed boundary change", async t => {
  const f = fixture(t); await f.finish();
  for (let i = 0; i < 9; i++) { f.zoom.step(1); await f.finish(); }
  assert.equal(f.zoom.percent, 190);
  f.zoom.step(1);
  assert.equal(f.zoom.canIncrease, false);
  await f.finish(true);
  assert.equal(f.zoom.canIncrease, true);
  f.zoom.step(1); await f.finish();
  assert.equal(f.zoom.percent, 200);
  const atMaximum = f.calls.length;
  f.zoom.step(1);
  assert.equal(f.calls.length, atMaximum);
  for (let i = 0; i < 15; i++) { f.zoom.step(-1); await f.finish(); }
  assert.equal(f.zoom.percent, 50);
  assert.equal(f.zoom.canDecrease, false);
  const atMinimum = f.calls.length;
  f.zoom.step(-1);
  assert.equal(f.calls.length, atMinimum);
});

test("shortcut variants share limits while image handling, IME and other modifiers retain ownership", async t => {
  const f = fixture(t); await f.finish();
  for (const overrides of [{}, { key: "+", shiftKey: true }, { key: "Add", code: "NumpadAdd" }]) {
    const event = key(overrides);
    assert.equal(f.zoom.handleKey(event), true);
    assert.equal(event.defaultPrevented, true);
    await f.finish();
  }
  assert.equal(f.zoom.percent, 130);
  for (const overrides of [{ key: "-", code: "Minus" }, { key: "_", code: "Minus", shiftKey: true }, { key: "Subtract", code: "NumpadSubtract" }]) {
    assert.equal(f.zoom.handleKey(key(overrides)), true);
    await f.finish();
  }
  assert.equal(f.zoom.percent, 100);
  for (const code of ["Digit0", "Numpad0"]) {
    f.zoom.step(1); await f.finish();
    assert.equal(f.zoom.handleKey(key({ code, key: "0" })), true);
    await f.finish();
    assert.equal(f.zoom.percent, 100);
  }
  const before = f.calls.length;
  for (const overrides of [
    { defaultPrevented: true }, { isComposing: true }, { ctrlKey: false }, { metaKey: true },
    { altKey: true }, { getModifierState: () => true }, { code: "Digit0", key: ")", shiftKey: true },
    { code: "Digit1", key: "1" }, { code: "Slash", key: "/" },
  ]) assert.equal(f.zoom.handleKey(key(overrides)), false);
  assert.equal(f.calls.length, before);
});

test("a fresh page always resets and browser-only hosts never claim native scale", async t => {
  const f = fixture(t); await f.finish();
  f.zoom.step(1); await f.finish();
  const second = windowZoom({ hidden: true, querySelector: () => ({}) });
  assert.equal(second.percent, null);
  assert.equal(f.calls.at(-1), 1);
  await f.finish();
  assert.equal(second.percent, 100);
  globalThis.isTauri = false;
  const browser = windowZoom({ hidden: true, querySelector: () => ({}) });
  assert.equal(browser.percent, null);
  assert.equal(browser.canIncrease, false);
  assert.equal(browser.canDecrease, false);
});
