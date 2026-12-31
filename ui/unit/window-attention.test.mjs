import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "./load-source.mjs";

const { windowAttention } = await loadSource("window-attention.ts");

function fixture(t, native = true) {
  const calls = [], pending = [], listeners = new Map();
  globalThis.isTauri = native;
  globalThis.window = {
    addEventListener: (name, callback) => listeners.set(name, callback),
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "main" } },
      invoke(command, args) {
        calls.push({ command, ...args });
        return new Promise((resolve, reject) => pending.push({ resolve, reject }));
      },
    },
  };
  t.after(() => { delete globalThis.window; delete globalThis.isTauri; });
  const attention = windowAttention();
  return {
    attention, calls, focus: () => listeners.get("focus")?.(),
    async finish(fail = false) {
      const request = pending.shift(); assert.ok(request);
      if (fail) request.reject(new Error("Native attention unavailable")); else request.resolve();
      await setImmediate();
    },
  };
}

function turn(thread = "one", id = "first") {
  return { key: { thread, id }, chat: { id: thread, text: "Preserved draft" } };
}

test("new reviews request native attention once across redraws and reconnect; a later review alerts again", async t => {
  const f = fixture(t), work = turn();
  f.attention.sync([work], true); assert.deepEqual(f.calls, []);
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true);
  assert.deepEqual(f.calls, [{ command: "plugin:window|request_user_attention", label: "main", value: { type: "Critical" } }]);
  await f.finish();
  f.attention.sync([work], true);
  f.attention.sync([], false);
  f.attention.sync([{ ...work, review: { request: 1, step: 0 } }], true);
  assert.equal(f.calls.length, 1);
  work.review = { step: 0, request: 2 };
  f.attention.sync([work], true); await f.finish();
  assert.equal(f.calls.length, 2);
  assert.equal(work.chat.text, "Preserved draft");
});

test("completion alerts for the current chat without unread state and a concurrent review wins priority", async t => {
  const f = fixture(t), a = turn(), b = turn("two");
  f.attention.sync([a, b], true);
  a.chat.lastOutcome = "Completed";
  f.attention.sync([b], true); await f.finish();
  assert.deepEqual(f.calls[0].value, { type: "Informational" });
  const c = turn("three"); c.review = { step: 1, request: 1 };
  b.chat.lastOutcome = "Failed";
  f.attention.sync([c], true); await f.finish();
  assert.deepEqual(f.calls[1].value, { type: "Critical" });
  f.attention.sync([c], true); assert.equal(f.calls.length, 2);
});

test("returning clears after an in-flight alert without changing the review or selection", async t => {
  const f = fixture(t), work = turn();
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true);
  f.focus(); f.focus();
  assert.equal(f.calls.length, 1);
  await f.finish();
  assert.equal(f.calls.length, 2); assert.equal(f.calls[1].value, null);
  await f.finish();
  f.attention.sync([work], true); f.focus();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(work.review, { step: 0, request: 1 });
});

test("a queued review keeps priority over later completions until returning clears it", async t => {
  const f = fixture(t), a = turn(), b = turn("two"), c = turn("three");
  f.attention.sync([a, b, c], true);
  a.review = { step: 0, request: 1 };
  f.attention.sync([a, b, c], true);
  b.review = { step: 0, request: 1 };
  f.attention.sync([a, b, c], true);
  c.chat.lastOutcome = "Completed";
  f.attention.sync([a, b], true);
  await f.finish();
  assert.deepEqual(f.calls[1].value, { type: "Critical" });
  a.review = { step: 0, request: 2 };
  f.attention.sync([a, b], true);
  f.focus();
  await f.finish();
  assert.equal(f.calls[2].value, null);
  await f.finish();
  assert.equal(f.calls.length, 3);
});

test("stops and interrupted recovery do not signal completion; distinct turns retain review identity", async t => {
  const f = fixture(t), work = turn();
  f.attention.sync([work], true);
  work.chat.lastOutcome = "Stopped";
  f.attention.sync([], true);
  f.attention.sync([work], true);
  work.chat.lastOutcome = "Interrupted";
  f.attention.sync([], true);
  assert.deepEqual(f.calls, []);
  for (const id of ["second", "third"]) {
    const next = turn("one", id); next.review = { step: 0, request: 1 };
    f.attention.sync([next], true); await f.finish();
  }
  assert.equal(f.calls.length, 2);
});

test("native failures remain quiet, do not loop on redraw and allow the next event to retry", async t => {
  const f = fixture(t), work = turn();
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true); await f.finish(true);
  f.attention.sync([work], true); assert.equal(f.calls.length, 1);
  f.focus(); await f.finish(true);
  work.review = { step: 0, request: 2 };
  f.attention.sync([work], true); await f.finish();
  assert.equal(f.calls.length, 3);
});

test("a browser-only client needs no native API", t => {
  const f = fixture(t, false), work = turn();
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true); f.focus();
  work.chat.lastOutcome = "Completed"; f.attention.sync([], true);
  assert.deepEqual(f.calls, []);
});
