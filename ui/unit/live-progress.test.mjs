import assert from "node:assert/strict";
import { test } from "node:test";
import { waitForTurn } from "../test/live/live-progress.mjs";

function clock(t) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 847_000 });
  t.mock.method(performance, "now", () => Date.now());
  const lines = [];
  t.mock.method(process.stderr, "write", line => { lines.push(line); return true; });
  return { lines, tick: ms => t.mock.timers.tick(ms) };
}

function wait(t, events, decided, timeout) {
  const result = Promise.withResolvers();
  const page = {
    waitForFunction(check, arg, options) {
      assert.equal(typeof check, "function");
      assert.equal(arg, undefined);
      assert.deepEqual(options, { timeout, polling: 100 });
      return result.promise;
    },
  };
  return { ...result, done: waitForTurn(page, events, decided) };
}

test("silent reasoning has bounded progress from the start of each wait", async t => {
  const { tick, lines } = clock(t);
  tick(72000);
  const first = wait(t, [], 0, 310000);
  tick(19999);
  assert.deepEqual(lines, []);
  tick(1);
  tick(20000);
  assert.deepEqual(lines, [
    "[live] Waiting for the model · 20s elapsed · 310s limit\n",
    "[live] Waiting for the model · 40s elapsed · 310s limit\n",
  ]);
  first.resolve();
  await first.done;
  tick(60000);
  assert.equal(lines.length, 2);
  const next = wait(t, [{ kind: "output" }], 1, 340000);
  tick(20000);
  assert.equal(lines.at(-1), "[live] Tool result received, waiting for the model · 20s elapsed · 340s limit\n");
  next.resolve();
  await next.done;
  tick(60000);
  assert.equal(lines.length, 3);
});

test("only allowlisted phases are emitted, and rejection clears the timer", async t => {
  const { tick, lines } = clock(t);
  const events = [];
  const request = wait(t, events, 1, 340000);
  for (const [kind, step, phase] of [
    ["permission", 1, "Waiting for the decision to take effect"],
    ["toolStarted", 1, "Waiting for the tool result"],
    ["output", 1, "Tool result received, waiting for the model"],
    ["permission", 2, "Waiting for the approval card"],
    ["blocked", 2, "Tool request blocked, waiting for the model"],
    ["secret-unrecognized", 2, "Waiting for the model"],
    ["failed", 2, "Waiting for the desktop to finish"],
  ]) {
    events.push({ kind, step, text: "private", message: "private", command: "private", arguments: "private", id: "private" });
    tick(20000);
    assert.equal(lines.at(-1), "[live] " + phase + " · " + events.length * 20 + "s elapsed · 340s limit\n");
  }
  const error = new Error("private");
  request.reject(error);
  await assert.rejects(request.done, e => e === error);
  tick(40000);
  assert.equal(lines.length, 7);
  assert.doesNotMatch(lines.join(""), /private|secret/);
});

test("immediate completion or a synchronous exception leaves no heartbeat", async t => {
  const { tick, lines } = clock(t);
  await waitForTurn({ waitForFunction() {} }, [], 0);
  await assert.rejects(waitForTurn({ waitForFunction() { throw Error("exception"); } }, [], 0));
  tick(80000);
  assert.deepEqual(lines, []);
});
