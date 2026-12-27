import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { session } from "./desktop.mjs";

test("a relative data directory opens a temporary window and never writes its draft", {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { profile, launch } = await session(t);
  const state = join(profile, "state");
  const file = join(state, "drafts.json");
  await mkdir(state);
  const saved = JSON.stringify({ items: [{ text: "Isolated", model: "" }], selected: 0 });
  await writeFile(file, saved);
  const temporary = await launch({ relativeState: true });
  const warning = temporary.page.locator("#draft-warning");
  await warning.waitFor();
  assert.match(await warning.textContent(), /keep changes in memory/);
  const editor = temporary.page.getByRole("textbox", { name: "Message" });
  assert.equal(await editor.inputValue(), "");
  assert.ok(await temporary.page.locator("#add-project").isDisabled());
  await editor.fill("Keep this temporary");
  await temporary.close(true);
  assert.equal(await readFile(file, "utf8"), saved);
  const restored = await launch();
  assert.ok(await restored.page.locator("#draft-warning").isHidden());
  assert.equal(await restored.page.locator("#prompt").inputValue(), "Isolated");
  await restored.close(true);
});
