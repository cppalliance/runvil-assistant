import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const built = await build({ entryPoints: [fileURLToPath(new URL("../../src/transcript/find-regex-worker.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", write: false });
const source = `import { parentPort } from 'node:worker_threads';
globalThis.addEventListener = (_, callback) => parentPort.on('message', data => callback({data}));
globalThis.postMessage = value => parentPort.postMessage(value);
${built.outputFiles[0].text}
globalThis.postMessage({ready: true});`;

// Even safe patterns run only in a worker. The test parent always owns a deadline.
async function scan(pattern, blocks, matchCase = false, milliseconds = 3000) {
  const worker = new Worker(new URL("data:text/javascript;base64," + Buffer.from(source).toString("base64")));
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Regex test worker did not initialize")), 3000);
      worker.once("error", reject);
      worker.on("message", reply => {
        if (reply.ready) {
          clearTimeout(timer);
          timer = setTimeout(() => resolve({ kind: "timeout" }), milliseconds);
          worker.postMessage({ type: "search", id: 1, request: { pattern, blocks, matchCase } });
        } else resolve(reply.outcome);
      });
    });
  } finally { clearTimeout(timer); await worker.terminate(); }
}

test("worker returns UTF-16 offsets, case policy, and block-local matches", async () => {
  const result = await scan("😀|cat", ["😀 Cat", "cat"]);
  assert.deepEqual(result.matches, [{ block: 0, start: 0, end: 2 }, { block: 0, start: 3, end: 6 }, { block: 1, start: 0, end: 3 }]);
  assert.equal((await scan("cat", ["Cat cat"], true)).matches.length, 1);
  assert.equal((await scan("a.*b", ["a", "b"])).matches.length, 0);
});

test("invalid syntax and zero-width expressions produce stable bounded outcomes", async () => {
  assert.equal((await scan("[", ["abc"])).kind, "invalid");
  const empty = await scan("(?=.)|$", ["😀a"]);
  assert.deepEqual(empty.matches, []);
  assert.equal(empty.skippedZeroWidth, true);
  const capped = await scan("a", ["a".repeat(1002)]);
  assert.equal(capped.matches.length, 1000);
  assert.equal(capped.capped, true);
});

test("a hostile expression is terminated by the parent deadline", async () => {
  assert.equal((await scan("(a+)+$", ["a".repeat(100_000) + "!"], false, 1000)).kind, "timeout");
});
