import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";

const { windowAttention } = await loadSource("shell/window-attention.ts");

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
  f.attention.sync([work], true, "all"); assert.deepEqual(f.calls, []);
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true, "all");
  assert.deepEqual(f.calls, [{ command: "plugin:window|request_user_attention", label: "main", value: { type: "Critical" } }]);
  await f.finish();
  f.attention.sync([work], true, "all");
  f.attention.sync([], false, "all");
  f.attention.sync([{ ...work, review: { request: 1, step: 0 } }], true, "all");
  assert.equal(f.calls.length, 1);
  work.review = { step: 0, request: 2 };
  f.attention.sync([work], true, "all"); await f.finish();
  assert.equal(f.calls.length, 2);
  assert.equal(work.chat.text, "Preserved draft");
});

test("completion alerts for the current chat without unread state and a concurrent review wins priority", async t => {
  const f = fixture(t), a = turn(), b = turn("two");
  f.attention.sync([a, b], true, "all");
  a.chat.lastOutcome = "Completed";
  f.attention.sync([b], true, "all"); await f.finish();
  assert.deepEqual(f.calls[0].value, { type: "Informational" });
  const c = turn("three"); c.review = { step: 1, request: 1 };
  b.chat.lastOutcome = "Failed";
  f.attention.sync([c], true, "all"); await f.finish();
  assert.deepEqual(f.calls[1].value, { type: "Critical" });
  f.attention.sync([c], true, "all"); assert.equal(f.calls.length, 2);
});

test("returning clears after an in-flight alert without changing the review or selection", async t => {
  const f = fixture(t), work = turn();
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true, "all");
  f.focus(); f.focus();
  assert.equal(f.calls.length, 1);
  await f.finish();
  assert.equal(f.calls.length, 2); assert.equal(f.calls[1].value, null);
  await f.finish();
  f.attention.sync([work], true, "all"); f.focus();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(work.review, { step: 0, request: 1 });
});

test("a queued review keeps priority over later completions until returning clears it", async t => {
  const f = fixture(t), a = turn(), b = turn("two"), c = turn("three");
  f.attention.sync([a, b, c], true, "all");
  a.review = { step: 0, request: 1 };
  f.attention.sync([a, b, c], true, "all");
  b.review = { step: 0, request: 1 };
  f.attention.sync([a, b, c], true, "all");
  c.chat.lastOutcome = "Completed";
  f.attention.sync([a, b], true, "all");
  await f.finish();
  assert.deepEqual(f.calls[1].value, { type: "Critical" });
  a.review = { step: 0, request: 2 };
  f.attention.sync([a, b], true, "all");
  f.focus();
  await f.finish();
  assert.equal(f.calls[2].value, null);
  await f.finish();
  assert.equal(f.calls.length, 3);
});

test("stops and interrupted recovery do not signal completion; distinct turns retain review identity", async t => {
  const f = fixture(t), work = turn();
  f.attention.sync([work], true, "all");
  work.chat.lastOutcome = "Stopped";
  f.attention.sync([], true, "all");
  f.attention.sync([work], true, "all");
  work.chat.lastOutcome = "Interrupted";
  f.attention.sync([], true, "all");
  assert.deepEqual(f.calls, []);
  for (const id of ["second", "third"]) {
    const next = turn("one", id); next.review = { step: 0, request: 1 };
    f.attention.sync([next], true, "all"); await f.finish();
  }
  assert.equal(f.calls.length, 2);
});

test("native failures remain quiet, do not loop on redraw and allow the next event to retry", async t => {
  const f = fixture(t), work = turn();
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true, "all"); await f.finish(true);
  f.attention.sync([work], true, "all"); assert.equal(f.calls.length, 1);
  f.focus(); await f.finish(true);
  work.review = { step: 0, request: 2 };
  f.attention.sync([work], true, "all"); await f.finish();
  assert.equal(f.calls.length, 3);
});

test("a browser-only client needs no native API", t => {
  const f = fixture(t, false), work = turn();
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true, "all"); f.focus();
  work.chat.lastOutcome = "Completed"; f.attention.sync([], true, "all");
  assert.deepEqual(f.calls, []);
});

test("only all signals completed, incomplete and failed replies; every mode keeps stopped work silent", async t => {
  const f = fixture(t);
  for (const mode of ["all", "approvals", "off"]) {
    const beforeMode = f.calls.length;
    f.attention.sync([], true, mode);
    if (f.calls.length !== beforeMode) await f.finish();
    for (const outcome of ["Completed", "Incomplete", "Failed", "Stopped", "Interrupted"]) {
      const work = turn(mode, outcome), before = f.calls.length;
      f.attention.sync([work], true, mode);
      work.chat.lastOutcome = outcome;
      f.attention.sync([], true, mode);
      const eligible = mode === "all" && ["Completed", "Incomplete", "Failed"].includes(outcome);
      assert.equal(f.calls.length, before + Number(eligible), `${mode}: ${outcome}`);
      if (eligible) { assert.deepEqual(f.calls.at(-1).value, { type: "Informational" }); await f.finish(); }
    }
  }
});

test("approvals-only signals new reviews while Off observes them without replay after enabling", async t => {
  const f = fixture(t), work = turn();
  f.attention.sync([work], true, "approvals");
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true, "approvals"); await f.finish();
  assert.deepEqual(f.calls.at(-1).value, { type: "Critical" });
  f.attention.sync([work], true, "off"); await f.finish();
  assert.equal(f.calls.at(-1).value, null);
  work.review = { step: 1, request: 2 };
  f.attention.sync([work], true, "off");
  f.attention.sync([work], true, "all");
  f.attention.sync([work], true, "all");
  assert.equal(f.calls.length, 2, "enabling cannot repeat an observed review");
  work.review = { step: 2, request: 3 };
  f.attention.sync([work], true, "all"); await f.finish();
  assert.deepEqual(f.calls.at(-1).value, { type: "Critical" });
  assert.equal(work.chat.text, "Preserved draft");
  assert.deepEqual(work.review, { step: 2, request: 3 });
});

test("muted completion observations and mode transitions never replay already observed work", t => {
  const f = fixture(t);
  for (const muted of ["approvals", "off"]) {
    const work = turn(muted);
    f.attention.sync([work], true, muted);
    work.chat.lastOutcome = "Completed";
    f.attention.sync([], true, muted);
    f.attention.sync([], true, "all");
    f.attention.sync([], true, "all");
  }
  assert.deepEqual(f.calls, []);
});

test("every mode change clears in-flight and queued attention even offline, without changing work", async t => {
  const f = fixture(t);
  for (const mode of ["approvals", "off", "all"]) {
    const work = turn(mode), before = f.calls.length;
    f.attention.sync([work], true, "all");
    work.review = { step: 0, request: 1 };
    f.attention.sync([work], true, "all");
    work.review = { step: 1, request: 2 };
    f.attention.sync([work], true, "all");
    // Re-enable from Off while the first native call is still outstanding.
    if (mode === "all") f.attention.sync([work], false, "off");
    f.attention.sync([work], false, mode);
    assert.equal(f.calls.length, before + 1);
    await f.finish();
    assert.equal(f.calls.length, before + 2);
    assert.equal(f.calls.at(-1).value, null, "the queued review was replaced with a clear");
    await f.finish();
    f.attention.sync([work], true, mode);
    assert.equal(f.calls.length, before + 2, "reconnecting cannot repeat the rebased review");
    assert.deepEqual(work.review, { step: 1, request: 2 });
    assert.equal(work.chat.text, "Preserved draft");
  }
});

test("a newer eligible review can replace the clear after a preference change", async t => {
  const f = fixture(t), work = turn();
  work.review = { step: 0, request: 1 };
  f.attention.sync([work], true, "all");
  f.attention.sync([work], false, "off");
  f.attention.sync([work], true, "approvals");
  work.review = { step: 1, request: 2 };
  f.attention.sync([work], true, "approvals");
  await f.finish();
  assert.deepEqual(f.calls.map(call => call.value), [{ type: "Critical" }, { type: "Critical" }]);
  await f.finish();
  f.focus(); await f.finish();
  assert.equal(f.calls.at(-1).value, null);
});
