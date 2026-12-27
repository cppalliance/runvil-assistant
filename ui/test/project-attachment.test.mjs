import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session } from "./desktop.mjs";

test("read the project-named attachment without approving a search of the project", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Folder", id: "local", path: toNamespacedPath(join(profile, "Folder")) };
  await mkdir(project.path);
  await writeFile(join(project.path, "notes.txt"), "match on disk");
  const state = join(profile, "state");
  await mkdir(state);
  const draft = { text: "Look at the attachment", model: "openrouter/vendor/fixture", project: project.id };
  await writeFile(join(state, "drafts.json"), JSON.stringify({ projects: [project], items: [draft], selected: 0 }));
  const desktop = await launch();
  const { page } = desktop;
  const editor = page.getByRole("textbox", { name: "Message" });
  const card = page.locator(".approval");
  const file = (name, text) => ({
    name, mimeType: "text/plain", buffer: Buffer.from(text + "\n" + "unshared\n".repeat(8800)),
  });
  const same = file("project", "match in memory");
  const tool = name => fixture.exchanges.at(-1).tools.map(t => t.function).find(fn => fn.name === name);
  const blocked = () => page.locator("article").last().getByText("Tool request blocked", { exact: true });
  await page.locator("#source").setInputFiles(same);
  const badge = page.locator("#selected .on-request");
  await badge.waitFor();
  assert.match(await badge.getAttribute("title"), /only outside a project chat/);
  fixture.requestCommands({ path: "/project", pattern: "match" }, { path: "/project", limit: 1 });
  assert.equal(await editor.inputValue(), draft.text);
  await editor.click();
  await editor.press("Enter");
  await card.getByText("/project", { exact: true }).waitFor();
  assert.equal(await blocked().count(), 1);
  assert.equal(tool("SearchAttachment"), undefined);
  assert.match(tool("Grep").description, /Do not search \/project\./);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /match in memory|unshared|SearchAttachment|Grep/);
  assert.match(await page.locator(".question .on-request").getAttribute("title"), /only outside a project chat/);
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const results = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(results.at(-1)), /match in memory/);
  assert.doesNotMatch(JSON.stringify(results), /match on disk|unshared/);
  fixture.finish(" read");
  await page.getByText("Hello read", { exact: true }).waitFor();

  await page.locator("#source").setInputFiles([same, file("other.txt", "a heron")]);
  await badge.nth(1).waitFor();
  fixture.requestCommands({ path: "/project", query: "heron" }, { path: "/other.txt", query: "heron" });
  await editor.fill("Search the other file");
  await editor.press("Enter");
  await card.getByText(/In-memory file only · \/other.txt/).waitFor();
  assert.equal(await blocked().count(), 1);
  assert.match(tool("SearchAttachment").description, /Do not search \/project\./);
  await card.getByRole("button", { name: "Deny" }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages.at(-1)), /declined this passage search/);
  for (const { messages } of fixture.exchanges) {
    assert.equal(JSON.stringify(messages).match(/Workspace for this turn\./g)?.length, 1);
    const [text] = messages.findLast(m => m.role === "user").content.split("\n\n");
    assert.match(text, /^Workspace for this turn\. Project files under \/project\/ are read-only\./);
    assert.match(text, /Read at \/project uses the attachment\./);
    assert.match(text, /It starts with copies of this turn's text attachments\./);
    assert.match(text, /Each tool call needs approval\./);
    assert.doesNotMatch(text, /Folder|[A-Za-z]:[\\/]/);
  }
  await desktop.close(true);
});
