import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("tab actions close only their chosen previews and reopen exact files and snapshots", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project");
  await mkdir(root);
  for (const name of ["a", "b", "c", "d"]) await writeFile(join(root, name + ".txt"), "Project " + name);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ project: "project", text: "Keep this draft", model: "" }], selected: 0,
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this draft"
    && document.querySelector("#connection")?.textContent === "");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const panel = page.locator("#file-viewer");
  const source = panel.locator("#file-source");
  const tabs = panel.getByRole("tablist", { name: "Open files" });
  const menu = page.getByRole("menu", { name: "Tab actions", exact: true });
  const tab = name => tabs.getByRole("tab", { name: name + ".txt", exact: true });
  const reads = () => commands.filter(command => command.kind === "previewFile").length;
  for (const name of ["a", "b", "c", "d", "a"]) {
    await panel.getByRole("treeitem", { name: name + ".txt", exact: true }).click();
    await source.getByText("Project " + name, { exact: true }).waitFor();
  }
  let count = reads();
  await tab("b").click({ button: "right" });
  await menu.waitFor();
  assert.equal(await tab("a").getAttribute("aria-selected"), "true");
  assert.equal(reads(), count);
  await page.keyboard.press("Escape");
  assert.ok(await tab("b").evaluate(node => node === document.activeElement));
  await tab("b").press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Close tabs to right", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "b.txt"]);
  assert.equal(await tab("a").getAttribute("aria-selected"), "true");
  assert.equal(reads(), count);
  await writeFile(join(root, "d.txt"), "Project d changed");
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("Project d changed", { exact: true }).waitFor();
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("Project c", { exact: true }).waitFor();
  count = reads();
  await tab("b").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Close other tabs", exact: true }).click();
  await source.getByText("Project b", { exact: true }).waitFor();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["b.txt"]);
  assert.equal(reads(), count + 1, "Bulk close may load only the final survivor");
  await tab("b").press("Shift+F10");
  assert.ok(await menu.getByRole("menuitem", { name: "Close other tabs", exact: true }).isDisabled());
  assert.ok(await menu.getByRole("menuitem", { name: "Close tabs to right", exact: true }).isDisabled());
  await page.keyboard.press("Escape");

  await page.locator("#source").setInputFiles({ name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("Separate attachment snapshot") });
  await page.locator("#selected").getByRole("button", { name: "Open file b.txt", exact: true }).click();
  await source.getByText("Separate attachment snapshot", { exact: true }).waitFor();
  assert.equal(await tab("b").count(), 2);
  count = reads();
  await tab("b").last().press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Move tab left", exact: true }).click();
  assert.equal(await tab("b").first().getAttribute("aria-selected"), "true");
  assert.equal(await source.textContent(), "Separate attachment snapshot");
  await tab("b").first().press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Move tab right", exact: true }).click();
  assert.equal(await tab("b").last().getAttribute("aria-selected"), "true");
  assert.equal(reads(), count, "Moving a snapshot never reads its same-named project file");
  await tab("b").first().click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Close other tabs", exact: true }).click();
  await source.getByText("Project b", { exact: true }).waitFor();
  count = reads();
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("Separate attachment snapshot", { exact: true }).waitFor();
  assert.equal(reads(), count, "Snapshot reopen never resolves a same-named project path");
  assert.equal(await page.locator("#prompt").inputValue(), "Keep this draft");
  assert.equal(fixture.exchanges.length, 0);

  await page.setViewportSize({ width: 390, height: 700 });
  await tab("b").last().press("Shift+F10");
  const bounds = await menu.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 700, JSON.stringify(bounds));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-tab-menu.png"), scale: "css" });
  }
  await menu.getByRole("menuitem", { name: "Close tab", exact: true }).click();
  await source.getByText("Project b", { exact: true }).waitFor();
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("Separate attachment snapshot", { exact: true }).waitFor();
  await page.setViewportSize({ width: 1121, height: 758 });
  await tab("b").first().click({ button: "right" });
  await page.locator("#create").click();
  await menu.waitFor({ state: "hidden" });
  assert.equal(await tabs.getByRole("tab").count(), 0);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length, 0);
  await desktop.close(true);
});

test("moving Files tabs preserves the active preview and draft while keyboard cycling and close-right follow their order", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project"); await mkdir(root);
  for (const name of ["a", "b", "c"]) {
    await writeFile(join(root, name + ".txt"), Array.from({ length: 200 }, (_, index) =>
      name + " line " + index + " " + "wide ".repeat(40)).join("\n"));
  }
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ project: "project", text: "Keep this draft", model: "" }], selected: 0,
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop, commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt");
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this draft"
    && document.querySelector("#connection")?.textContent === "");
  await prompt.evaluate(node => node.setSelectionRange(5, 10));
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  const tabs = panel.getByRole("tablist", { name: "Open files" });
  const tab = name => tabs.getByRole("tab", { name: name + ".txt", exact: true });
  const menu = page.getByRole("menu", { name: "Tab actions", exact: true });
  const reads = () => commands.filter(command => command.kind === "previewFile").length;
  for (const name of ["a", "b", "c", "b"]) {
    await panel.getByRole("treeitem", { name: name + ".txt", exact: true }).click();
    await source.getByText(new RegExp("^" + name + " line 0")).waitFor();
  }
  const content = await source.evaluateHandle(node => node.firstChild);
  const position = await source.evaluate(node => { node.scrollTo(50, 600); return [node.scrollLeft, node.scrollTop]; });
  const count = reads();
  await tab("a").click({ button: "right" });
  assert.ok(await menu.getByRole("menuitem", { name: "Move tab left", exact: true }).isDisabled());
  await menu.getByRole("menuitem", { name: "Move tab right", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["b.txt", "a.txt", "c.txt"]);
  assert.equal(await tab("b").getAttribute("aria-selected"), "true");
  assert.ok(await tab("a").evaluate(node => node === document.activeElement));
  await tab("b").press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Move tab right", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "b.txt", "c.txt"]);
  assert.ok(await tab("b").evaluate(node => node === document.activeElement));
  assert.ok(await source.evaluate((node, original) => node.firstChild === original, content));
  assert.deepEqual(await source.evaluate(node => [node.scrollLeft, node.scrollTop]), position);
  assert.equal(reads(), count);
  await page.keyboard.press("Control+Shift+t");
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "b.txt", "c.txt"], "Moving creates no closed-tab history");
  await tab("c").press("Shift+F10");
  assert.ok(await menu.getByRole("menuitem", { name: "Move tab right", exact: true }).isDisabled());
  await menu.getByRole("menuitem", { name: "Move tab left", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "c.txt", "b.txt"]);
  await tab("b").press("Control+Shift+Tab"); await source.getByText(/^c line 0/).waitFor();
  await tab("c").press("ArrowRight"); await source.getByText(/^b line 0/).waitFor();
  await tab("a").press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Close tabs to right", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt"]);
  await source.getByText(/^a line 0/).waitFor();
  await page.keyboard.press("Control+Shift+t"); await source.getByText(/^b line 0/).waitFor();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "b.txt"]);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep this draft", 5, 10]);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length, 0);
  assert.equal(fixture.exchanges.length, 0);
  await content.dispose(); await desktop.close(true);
});
