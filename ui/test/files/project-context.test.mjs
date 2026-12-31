import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("a project keeps shared instructions and attachments through a rename", {
  skip: process.platform !== "win32", timeout: 50000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Runvil");
  await mkdir(root);
  await writeFile(join(root, "AGENTS.md"), "Reviewed marker");
  await writeFile(join(root, "note.txt"), "Disk marker");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Read the attachment", project: "demo", model: "openrouter/vendor/fixture" }],
    selected: 0, projects: [{ id: "demo", name: "Project name", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt");
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  const tools = index => fixture.exchanges[index].tools.map(tool => tool.function.name).sort();
  const messages = index => JSON.stringify(fixture.exchanges[index].messages);
  const allow = async result => {
    await approval.getByRole("button", { name: "Allow once" }).click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" " + result);
    await page.getByText("Hello " + result, { exact: true }).waitFor();
  };

  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Read the attachment");
  await page.locator("#toggle-panel").click();
  await page.getByRole("treeitem", { name: "AGENTS.md", exact: true }).click();
  await page.locator("#file-options").click();
  await page.locator("#rich-preview").click();
  await page.locator("#file-source").waitFor();
  assert.equal(await page.locator("#file-source").textContent(), "Reviewed marker");
  await page.locator("#file-options").click();
  await page.getByRole("menuitem", { name: "Use for this turn" }).click();
  await page.locator("#project-instructions").getByText("AGENTS.md").waitFor();
  await page.locator("#source").setInputFiles({
    name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Temporary marker"),
  });
  await page.locator("#selected").getByText("note.txt").waitFor();
  fixture.requestCommands({ path: "/note.txt" });
  await prompt.press("Enter");
  await approval.waitFor();
  assert.ok(tools(0).includes("Read"));
  assert.ok(!tools(0).includes("Shell"));
  assert.match(messages(0), /Project files under \/project/);
  assert.match(messages(0), /Reviewed marker/);
  assert.doesNotMatch(messages(0), /Project name|Disk marker/);
  await allow("temporary");
  assert.match(fixture.exchanges[1].messages.at(-1).content, /Temporary marker/);

  await page.locator(".project .folder").hover();
  await page.locator("#project-preview .rename-project").click();
  const field = page.getByRole("textbox", { name: "Project name" });
  await field.fill("Renamed");
  await field.press("Enter");
  await page.waitForFunction(() => document.querySelector("#project-name")?.textContent === "Renamed");
  fixture.requestCommands({ path: "/project/note.txt" });
  await prompt.fill("Read the project file");
  await prompt.press("Enter");
  await approval.getByText("/project/note.txt", { exact: true }).waitFor();
  assert.ok(tools(2).includes("ListDir"));
  assert.doesNotMatch(messages(2), /Reviewed marker|Disk marker|Rename the project/);
  await allow("project");
  assert.match(fixture.exchanges[3].messages.at(-1).content, /Disk marker/);
  await desktop.close(true);
});
