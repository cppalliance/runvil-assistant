import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { savedState, session } from "../desktop.mjs";

test("Files copies exact project paths by pointer and keyboard without reading, sending or replacing the draft", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Runvil"), directory = "設計 notes", name = "Guide [A].txt";
  await mkdir(join(root, directory), { recursive: true });
  await writeFile(join(root, "Preview.txt"), "Keep this preview");
  await writeFile(join(root, directory, name), Buffer.alloc(1024 * 1024 + 1, "x"));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: ["Keep this draft", "Other draft"].map(text => ({ text, project: "demo", model: "openrouter/vendor/fixture" })),
    selected: 0, projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => { client.send(frame); });
  });
  await page.reload();
  await page.evaluate(() => {
    window.pathCopies = [];
    navigator.clipboard.writeText = async text => {
      if (window.copyDenied) throw new Error("Clipboard denied");
      if (window.holdCopy) await new Promise(resolve => { window.finishCopy = resolve; });
      window.pathCopies.push(text);
    };
  });
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  const folder = panel.getByRole("treeitem", { name: directory, exact: true });
  const file = panel.getByRole("treeitem", { name, exact: true });
  const menu = panel.getByRole("menu", { name: "File actions", exact: true });
  const copy = menu.getByRole("menuitem", { name: "Copy project path", exact: true });
  const copied = () => page.evaluate(() => window.pathCopies);
  const chat = title => page.locator("nav .chat").filter({ hasText: title });
  await page.locator("#toggle-panel").click();
  await panel.getByRole("treeitem", { name: "Preview.txt", exact: true }).click();
  await panel.locator(".file-source").getByText("Keep this preview", { exact: true }).waitFor();
  const reads = commands.filter(command => command.kind === "previewFile").length;
  await folder.click(); await file.waitFor();
  await folder.click({ button: "right" });
  await copy.waitFor();
  assert.equal(await menu.getByRole("menuitem", { name: "Add to chat", exact: true }).count(), 0);
  await copy.click();
  await page.locator(".toast-stack").getByText("Copied project path", { exact: true }).waitFor();
  assert.deepEqual(await copied(), ["/project/" + directory]);
  assert.equal(await folder.getAttribute("aria-expanded"), "true");

  await page.evaluate(() => { window.copyDenied = true; });
  await file.focus(); await page.keyboard.press("Shift+F10");
  await page.keyboard.press("ArrowDown");
  assert.equal(await copy.evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Enter");
  await page.locator(".toast-stack").getByText("Copy failed. Try again.", { exact: true }).waitFor();
  assert.deepEqual(await copied(), ["/project/" + directory]);
  await page.evaluate(() => { window.copyDenied = false; });
  await file.focus(); await page.keyboard.press("Shift+F10");
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
  await page.locator(".toast-stack").getByText("Copied project path", { exact: true }).waitFor();
  assert.deepEqual(await copied(), ["/project/" + directory, "/project/" + directory + "/" + name]);
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.equal(await panel.locator(".file-source").innerText(), "Keep this preview");
  assert.equal(commands.filter(command => command.kind === "previewFile").length, reads);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "steer"].includes(command.kind)).length, 0);
  assert.equal(fixture.exchanges.length, 0);

  // A menu from the previous chat cannot perform a later write.
  await file.click({ button: "right" });
  const stale = await copy.elementHandle();
  await chat("Other draft").click();
  await stale.evaluate(button => button.click());
  assert.equal((await copied()).length, 2);
  await chat("Keep this draft").click(); await page.locator("#toggle-panel").click();
  await folder.click(); await file.waitFor();

  // A write already chosen may finish, but its status cannot enter another chat.
  await page.evaluate(() => { window.holdCopy = true; });
  await file.click({ button: "right" }); await copy.click();
  await page.waitForFunction(() => typeof window.finishCopy === "function");
  await chat("Other draft").click();
  await page.evaluate(() => { window.finishCopy(); });
  await page.waitForFunction(() => window.pathCopies.length === 3);
  await page.locator("#toggle-panel").click();
  assert.equal(await page.locator(".toast").count(), 0);
  assert.equal(await prompt.inputValue(), "Other draft");
  await page.setViewportSize({ width: 390, height: 758 });
  await folder.click({ button: "right" }); await copy.waitFor();
  assert.ok(await menu.evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; }));
  await page.keyboard.press("Escape");
  await desktop.close(true);
});
