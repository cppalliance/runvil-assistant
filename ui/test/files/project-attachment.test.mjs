import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("reject a project-named attachment and read its renamed copy with generic consent", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Folder", id: "local", path: toNamespacedPath(join(profile, "Folder")) };
  await mkdir(project.path);
  await writeFile(join(project.path, "notes.txt"), "match on disk");
  const state = join(profile, "state");
  await mkdir(state);
  const draft = { text: "Look at the attachment", model: "openrouter/vendor/fixture", project: project.id };
  await writeFile(join(state, "drafts.json"), JSON.stringify(savedState({ projects: [project], items: [draft], selected: 0 })));
  const desktop = await launch();
  const { page } = desktop;
  const editor = page.getByRole("textbox", { name: "Message" });
  const card = page.locator(".approval");
  const file = (name, text) => ({
    name, mimeType: "text/plain", buffer: Buffer.from(text + "\n" + "unshared\n".repeat(8800)),
  });
  const same = file("project", "match in memory");
  const tool = name => fixture.exchanges.at(-1).tools.map(t => t.function).find(fn => fn.name === name);
  await page.locator("#source").setInputFiles(same);
  await page.locator("#selected .on-request").waitFor();
  assert.equal(await editor.inputValue(), draft.text);
  await editor.click();
  await editor.press("Enter");
  await page.getByText("Rename the attachment named project before using a project workspace.", { exact: true }).waitFor().catch(async error => {
    throw new Error("Collision state: " + JSON.stringify({ activity: await page.locator(".activity").allTextContents(), exchanges: fixture.exchanges.length, prompt: await editor.inputValue() }), { cause: error });
  });
  assert.equal(fixture.exchanges.length, 0);

  await page.locator("#selected").getByRole("button", { name: "Remove attachment", exact: true }).click();
  await page.locator("#source").setInputFiles(file("shared.txt", "match in memory"));
  fixture.requestCommands({ path: "/shared.txt", limit: 1 });
  await editor.fill("Read the renamed attachment");
  await editor.press("Enter");
  await card.getByText("/shared.txt", { exact: true }).waitFor();
  assert.ok(tool("Read"));
  assert.equal(tool("SearchAttachment"), undefined);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /match in memory|unshared/);
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const results = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(results.at(-1)), /match in memory/);
  assert.doesNotMatch(JSON.stringify(results), /match on disk|unshared/);
  fixture.finish(" read");
  await page.getByText("Hello read", { exact: true }).waitFor();
  await desktop.close(true);
});
