import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const built = await build({ entryPoints: [fileURLToPath(new URL("../../src/transcript/find-regex.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", write: false });
const { regexFind } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));

function setup(t) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  const workers = [];
  globalThis.Worker = class {
    constructor(url, options) { assert.equal(url, "/find-regex-worker.js"); assert.equal(options.type, "module"); workers.push(this); }
    postMessage(message) { this.message = message; }
    terminate() { this.terminated = true; }
    reply(outcome) { this.onmessage({ data: { type: "result", id: this.message.id, outcome } }); }
  };
  t.after(() => { if (saved) Object.defineProperty(globalThis, "Worker", saved); else delete globalThis.Worker; });
  return { scanner: regexFind(), workers };
}
const request = () => ({ pattern: "a", matchCase: false, blocks: ["abc"] });

test("supersession settles before rejecting oversized input and late replies cannot replace it", async t => {
  const { scanner, workers } = setup(t);
  const first = request();
  const pending = scanner.search(first);
  assert.equal((await scanner.search({ ...request(), pattern: "a".repeat(513) })).kind, "oversized");
  assert.equal((await pending).kind, "cancelled");
  assert.equal((await pending).request, first);
  assert.ok(workers[0].terminated);
  workers[0].reply({ kind: "invalid" });
  assert.equal((await pending).kind, "cancelled");
});

test("every terminal reply terminates its worker and preserves request identity", async t => {
  const { scanner, workers } = setup(t);
  for (const outcome of [{ kind: "invalid" }, { kind: "matches", matches: [{ block: 0, start: 0, end: 1 }], capped: false, skippedZeroWidth: false }]) {
    const input = request();
    const pending = scanner.search(input);
    workers.at(-1).reply(outcome);
    assert.deepEqual(await pending, { ...outcome, request: input });
    assert.ok(workers.at(-1).terminated);
  }
});

test("cancel, malformed ranges, and unavailable workers settle without rejection", async t => {
  const { scanner, workers } = setup(t);
  const pending = scanner.search(request());
  scanner.cancel(); scanner.cancel();
  assert.equal((await pending).kind, "cancelled");
  for (const matches of [[{ block: 0, start: 0, end: 99 }], [{ block: 0, start: 1, end: 1 }], [{ block: 1, start: 0, end: 1 }]]) {
    const next = scanner.search(request());
    workers.at(-1).reply({ kind: "matches", matches, capped: false, skippedZeroWidth: false });
    assert.equal((await next).kind, "unavailable");
    assert.ok(workers.at(-1).terminated);
  }
  globalThis.Worker = class { constructor() { throw new Error("blocked"); } };
  assert.equal((await scanner.search(request())).kind, "unavailable");
});

test("deadline settles and terminates an unresponsive worker", async t => {
  const { scanner, workers } = setup(t);
  assert.equal((await scanner.search(request())).kind, "timeout");
  assert.ok(workers[0].terminated);
});

test("a result queued across suspension cannot beat the elapsed deadline", async t => {
  const { scanner, workers } = setup(t);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const pending = scanner.search(request());
  now = 1001;
  workers[0].reply({ kind: "invalid" });
  assert.equal((await pending).kind, "timeout");
  assert.ok(workers[0].terminated);
});

test("source and block limits reject the entire request without creating a worker", async t => {
  const { scanner, workers } = setup(t);
  assert.equal((await scanner.search({ ...request(), blocks: ["a".repeat(2 * 1024 * 1024 + 1)] })).limit, "source");
  assert.equal((await scanner.search({ ...request(), blocks: Array(20_001).fill("") })).limit, "blocks");
  assert.equal(workers.length, 0);
});
