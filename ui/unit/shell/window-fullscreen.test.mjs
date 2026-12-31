import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
const { windowFullscreen } = await loadSource("shell/window-fullscreen.ts");

function fixture(t, native = true) {
  const calls = [], pending = [], listeners = new Map();
  const home = { append(item) { item.parentElement = this; } };
  const notice = { hidden: true, parentElement: home };
  const close = [];
  const dialog = { append(item) { item.parentElement = this; }, addEventListener(type, action, options) {
    assert.equal(type, "close"); assert.deepEqual(options, { once: true }); close.push(action);
  } };
  let modal = false;
  const focused = {};
  globalThis.document = { activeElement: focused, querySelector: () => modal ? dialog : null };
  globalThis.isTauri = native;
  globalThis.window = { addEventListener: (type, action) => listeners.set(type, action), __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" } },
    invoke(command, args) {
      assert.equal(args.label, "main"); calls.push([command, args.value]);
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
  } };
  t.after(() => { delete globalThis.window; delete globalThis.isTauri; delete globalThis.document; });
  const fullscreen = windowFullscreen(notice);
  return { fullscreen, calls, notice, home, dialog, close, focused, modal: () => { modal = true; }, resize: () => listeners.get("resize")(),
    async finish(value, failure = false) {
      const operation = pending.shift(); assert.ok(operation);
      if (failure) operation.reject(new Error("native failure")); else operation.resolve(value);
      await setImmediate();
    },
  };
}
function key(options = {}) {
  return { key: "F11", defaultPrevented: false, repeat: false, ctrlKey: false, metaKey: false,
    altKey: false, shiftKey: false, isComposing: false, getModifierState: () => false,
    preventDefault() { this.defaultPrevented = true; }, ...options };
}

test("fullscreen queries fresh state, serializes transitions and publishes only native confirmation", async t => {
  const f = fixture(t), states = [];
  f.fullscreen.onChange(() => states.push(f.fullscreen.active));
  assert.equal(f.fullscreen.available, false); assert.equal(f.fullscreen.active, null);
  await f.finish(false); assert.equal(f.fullscreen.available, true);
  f.fullscreen.toggle(); f.fullscreen.toggle(); f.resize();
  assert.equal(f.calls.length, 2);
  await f.finish(true);
  assert.deepEqual(f.calls.at(-1), ["plugin:window|set_fullscreen", false]);
  assert.equal(f.fullscreen.active, true);
  await f.finish();
  assert.deepEqual(f.calls.at(-1), ["plugin:window|is_fullscreen", undefined]);
  await f.finish(false);
  assert.equal(f.fullscreen.active, false); assert.equal(f.fullscreen.available, true);
  assert.deepEqual(states, [false, false, false]);
  f.resize(); await f.finish(true); assert.equal(f.fullscreen.active, true);
});

test("query and uncertain write failures keep a visible retry and requery before another change", async t => {
  const f = fixture(t);
  await f.finish(undefined, true);
  assert.equal(f.notice.hidden, true); assert.equal(f.fullscreen.active, null); assert.equal(f.fullscreen.available, true);
  f.fullscreen.toggle(); await f.finish(false); await f.finish(undefined, true);
  assert.equal(f.notice.hidden, false); assert.equal(f.fullscreen.active, null);
  f.fullscreen.toggle(); await f.finish(true);
  assert.deepEqual(f.calls.at(-1), ["plugin:window|set_fullscreen", false]);
  await f.finish(); await f.finish(false);
  assert.equal(f.notice.hidden, true); assert.equal(f.fullscreen.active, false);
});

test("only bare F11 activates and held repeats are consumed", async t => {
  const f = fixture(t); await f.finish(false);
  for (const options of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true },
    { isComposing: true }, { defaultPrevented: true }, { getModifierState: () => true }, { key: "F10" }]) {
    assert.equal(f.fullscreen.handleKey(key(options)), false);
  }
  const repeated = key({ repeat: true }); assert.equal(f.fullscreen.handleKey(repeated), true);
  assert.equal(repeated.defaultPrevented, true); assert.equal(f.calls.length, 1);
  const press = key(); assert.equal(f.fullscreen.handleKey(press), true);
  assert.equal(press.defaultPrevented, true); assert.equal(f.calls.length, 2);
  await f.finish(false); await f.finish(); await f.finish(true);
});

test("browser-only fullscreen is unavailable without a native operation", t => {
  const f = fixture(t, false);
  assert.equal(f.fullscreen.available, false); f.fullscreen.toggle(); f.resize();
  assert.deepEqual(f.calls, []); assert.equal(f.notice.hidden, true);
});


test("passive reads are quiet and explicit failure is nonblocking in the current dialog", async t => {
  const f = fixture(t); await f.finish(false);
  f.resize(); await f.finish(undefined, true);
  assert.equal(f.notice.hidden, true);
  f.modal(); f.fullscreen.toggle(); await f.finish(undefined, true);
  assert.equal(f.notice.hidden, false);
  assert.equal(f.notice.parentElement, f.dialog);
  assert.equal(document.activeElement, f.focused);
  assert.equal(f.close.length, 1);
  f.fullscreen.toggle(); await f.finish(undefined, true);
  assert.equal(f.close.length, 1);
  assert.equal(Object.hasOwn(f.notice, "popover"), false);
  f.close[0](); assert.equal(f.notice.parentElement, f.home);
  assert.equal(document.activeElement, f.focused);
});
