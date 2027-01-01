import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";

const { initializeTitlebar } = await loadSource("shell/titlebar.ts");

function fixture(t, { native = true, missing = false } = {}) {
  const saved = new Map(["window", "isTauri"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const calls = [], pending = [], frames = new Map(), listeners = new Map();
  let nextFrame = 0;
  const button = () => ({ title: "", attributes: {}, classes: new Set(),
    setAttribute(name, value) { this.attributes[name] = value; },
    get classList() { return { toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) }; },
  });
  const minimize = button(), maximize = button(), close = button();
  const host = { hidden: true, querySelector: selector => missing ? null : ({
    ".minimize": minimize, ".maximize": maximize, ".close": close,
  })[selector] };
  globalThis.isTauri = native;
  globalThis.window = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: id => frames.delete(id),
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "main" } },
      invoke(command, args) {
        assert.equal(args.label, "main");
        const name = command.split("|")[1];
        calls.push([name, args.value]);
        return new Promise((resolve, reject) => pending.push({ name, resolve, reject }));
      },
    },
  };
  t.after(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  initializeTitlebar(host);
  const f = {
    host, minimize, maximize, close, calls, pending, frames, listeners,
    resize: () => listeners.get("resize")?.(),
    frame() {
      const scheduled = [...frames.values()]; frames.clear();
      for (const callback of scheduled) callback();
    },
    async finish(name, value, failure = false) {
      const index = pending.findIndex(operation => operation.name === name);
      assert.notEqual(index, -1, name + " must be pending");
      const [operation] = pending.splice(index, 1);
      if (failure) operation.reject(new Error("Native failure")); else operation.resolve(value);
      await setImmediate();
    },
    async ready() {
      assert.equal(host.hidden, true);
      await f.finish("is_maximized", false);
      assert.equal(host.hidden, true);
      await f.finish("set_decorations");
      assert.equal(host.hidden, false);
    },
  };
  return f;
}

for (const options of [{ native: false }, { missing: true }]) {
  test("titlebar leaves native decorations alone with " + JSON.stringify(options), t => {
    const f = fixture(t, options);
    assert.deepEqual(f.calls, []);
    assert.equal(f.host.hidden, true);
    assert.equal(f.listeners.size, 0);
  });
}

for (const failure of ["is_maximized", "set_decorations"]) {
  test("failed initial " + failure + " never exposes custom controls", async t => {
    const f = fixture(t);
    if (failure === "set_decorations") await f.finish("is_maximized", false);
    await f.finish(failure, undefined, true);
    assert.equal(f.host.hidden, true);
    assert.equal(f.listeners.size, 0);
    assert.equal(f.frames.size, 0);
  });
}

test("resize bursts share one frame and one read while retaining the last window state", async t => {
  const f = fixture(t); await f.ready();
  assert.deepEqual(f.calls, [["is_maximized", undefined], ["set_decorations", false]]);
  for (let i = 0; i < 20; i++) f.resize();
  assert.equal(f.frames.size, 1);
  assert.equal(f.calls.length, 2);
  f.frame();
  for (let i = 0; i < 20; i++) { f.resize(); f.frame(); }
  assert.equal(f.pending.filter(operation => operation.name === "is_maximized").length, 1);
  assert.equal(f.calls.length, 3);
  await f.finish("is_maximized", true);
  assert.equal(f.maximize.title, "Restore");
  assert.equal(f.frames.size, 1);
  f.frame(); await f.finish("is_maximized", false);
  assert.equal(f.maximize.title, "Maximize");
  assert.equal(f.maximize.attributes["aria-label"], "Maximize");
  assert.equal(f.maximize.classes.has("restore"), false);
  assert.equal(f.frames.size, 0);
  f.host.hidden = true; f.resize();
  assert.equal(f.frames.size, 0);
});

test("maximize refreshes immediately when idle and joins a pending read without overlap", async t => {
  const f = fixture(t); await f.ready();
  f.resize(); assert.equal(f.frames.size, 1);
  f.maximize.onclick(); await f.finish("toggle_maximize");
  assert.equal(f.frames.size, 0, "explicit refresh consumes the scheduled passive refresh");
  assert.equal(f.pending.filter(operation => operation.name === "is_maximized").length, 1);
  f.maximize.onclick(); await f.finish("toggle_maximize");
  assert.equal(f.pending.filter(operation => operation.name === "is_maximized").length, 1);
  await f.finish("is_maximized", true);
  assert.equal(f.frames.size, 1);
  f.frame(); await f.finish("is_maximized", false);
  assert.equal(f.maximize.title, "Maximize");
  assert.equal(f.frames.size, 0);
});

test("native failure cancels scheduled refresh and disables late events", async t => {
  const f = fixture(t); await f.ready();
  f.resize(); assert.equal(f.frames.size, 1);
  f.minimize.onclick(); await f.finish("minimize", undefined, true);
  assert.equal(f.frames.size, 0);
  assert.deepEqual(f.calls.at(-1), ["set_decorations", true]);
  const count = f.calls.length;
  f.resize(); f.frame(); f.maximize.onclick(); f.close.onclick();
  assert.equal(f.calls.length, count);
  await f.finish("set_decorations");
  assert.equal(f.host.hidden, true);
});

test("fallback ignores an outstanding state read and an already-started maximize completion", async t => {
  const f = fixture(t); await f.ready();
  f.resize(); f.frame(); f.resize();
  f.maximize.onclick(); f.close.onclick();
  await f.finish("close", undefined, true);
  await f.finish("is_maximized", true);
  await f.finish("toggle_maximize");
  assert.equal(f.maximize.title, "Maximize");
  assert.equal(f.frames.size, 0);
  await f.finish("set_decorations");
  assert.equal(f.host.hidden, true);
});

test("a failed passive read drops trailing work and preserves the failed-fallback close hint", async t => {
  const f = fixture(t); await f.ready();
  f.resize(); f.frame(); f.resize();
  await f.finish("is_maximized", undefined, true);
  assert.equal(f.frames.size, 0);
  await f.finish("set_decorations", undefined, true);
  assert.equal(f.close.title, "Use Alt+F4 to close");
  const count = f.calls.length;
  f.resize(); f.frame();
  assert.equal(f.calls.length, count);
});
