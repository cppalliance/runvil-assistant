import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("an invalid profile path or malformed drafts fail startup without replacing saved data", {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { profile, launch } = await session(t);
  const state = join(profile, "state");
  const file = join(state, "drafts.json");
  await mkdir(state);
  const saved = JSON.stringify(savedState({ items: [{ text: "Isolated", model: "" }], selected: 0 }));
  await writeFile(file, saved);
  await launch({ relativeState: true, expectFailure: true });
  assert.equal(await readFile(file, "utf8"), saved);
  await writeFile(file, "malformed saved drafts");
  await launch({ expectFailure: true });
  assert.equal(await readFile(file, "utf8"), "malformed saved drafts");
  await writeFile(file, saved);
  const restored = await launch();
  assert.ok(await restored.page.locator("#draft-warning").isHidden());
  assert.equal(await restored.page.locator("#prompt").inputValue(), "Isolated");
  await restored.close(true);
});
