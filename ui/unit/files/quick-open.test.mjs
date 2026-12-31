import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { fileSearch } = await loadSource("files/file-search.ts");

test("quick open keeps filename results scoped to the latest project and discards cancelled responses", { timeout: 2500 }, async t => {
  const previous = globalThis.window;
  globalThis.window = globalThis;
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const commands = [], firstResults = [], secondResults = [];
  let sent = Promise.withResolvers();
  const search = fileSearch(command => {
    commands.push(command);
    if (command.kind === "findFiles") sent.resolve(command);
    return true;
  });
  search.inProject("first")("report", paths => firstResults.push(paths));
  const first = await sent.promise;
  sent = Promise.withResolvers();
  const cancel = search.inProject("second")("report", paths => secondResults.push(paths));
  const second = await sent.promise;
  search.receive(first.id, ["/project/old-report.md"]);
  assert.deepEqual(firstResults, [undefined]);
  assert.deepEqual(secondResults, []);
  assert.equal(second.project, "second");
  cancel();
  search.receive(second.id, ["/project/report.md"]);
  assert.deepEqual(secondResults, []);
  assert.equal(commands.filter(command => command.kind === "cancelFindFiles").length, 2);
});
