import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("quick open reuses the filename filter without disturbing preview or draft until activation", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project");
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "docs", "first.md"), "# First preview\n");
  await writeFile(join(root, "docs", "second.md"), "# Second preview\n");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    selected: 0, items: [{ text: "Keep my draft", project: "demo", model: "" }],
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => client.send(frame));
  });
  await page.reload();
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  await prompt.click();
  await page.keyboard.press("Control+p");
  await filter.waitFor();
  assert.equal(await filter.evaluate(node => document.activeElement === node), true);
  await filter.fill("first");
  const first = panel.getByRole("treeitem", { name: "docs/first.md", exact: true });
  await first.waitFor();
  await filter.press("ArrowDown");
  assert.equal(await first.evaluate(node => document.activeElement === node), true);
  await first.press("Enter");
  await panel.getByRole("heading", { name: "First preview" }).waitFor();
  const reads = () => commands.filter(command => command.kind === "previewFile");
  assert.equal(reads().length, 1);
  const mode = await panel.getAttribute("class");
  await page.keyboard.press("Control+p");
  assert.deepEqual(await filter.evaluate(node => [document.activeElement === node, node.value, node.selectionStart, node.selectionEnd]), [true, "first", 0, 5]);
  assert.equal(await panel.getAttribute("class"), mode);
  await panel.getByRole("heading", { name: "First preview" }).waitFor();
  await filter.fill("no-such-file");
  await panel.getByText("No matching files", { exact: true }).waitFor();
  await filter.press("Enter");
  assert.equal(reads().length, 1);
  await panel.getByRole("heading", { name: "First preview" }).waitFor();
  await filter.press("Escape");
  assert.equal(await filter.inputValue(), "");
  assert.equal(await panel.isVisible(), true);
  await panel.getByRole("heading", { name: "First preview" }).waitFor();
  await filter.fill("second");
  await panel.getByRole("treeitem", { name: "docs/second.md", exact: true }).waitFor();
  await page.locator("#toggle-panel").click();
  await panel.waitFor({ state: "hidden" });
  await prompt.click();
  await page.keyboard.press("Control+p");
  assert.deepEqual(await filter.evaluate(node => [document.activeElement === node, node.value, node.selectionStart, node.selectionEnd]), [true, "second", 0, 6]);
  await panel.getByRole("heading", { name: "First preview" }).waitFor();
  await filter.press("ArrowDown");
  await page.keyboard.press("Enter");
  await panel.getByRole("heading", { name: "Second preview" }).waitFor();
  assert.deepEqual(reads().map(command => command.path), ["/project/docs/first.md", "/project/docs/second.md"]);
  await page.keyboard.press("Control+p");
  await filter.press("Escape");
  await filter.press("Escape");
  await panel.getByRole("heading", { name: "First preview" }).waitFor();
  assert.equal(await panel.getByRole("tab", { name: "first.md", exact: true }).getAttribute("aria-selected"), "true");
  await panel.getByRole("button", { name: "Close tab", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Keep my draft");
  assert.equal(fixture.exchanges.length, 0);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "steer", "stop"].includes(command.kind)).length, 0);
  await desktop.close(true);
});
