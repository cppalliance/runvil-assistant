import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const lines = prefix => Array.from({ length: 300 }, (_, i) => prefix + " line " + (i + 1) + " " + "wide ".repeat(40)).join("\n");
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const offset = pane => pane.evaluate(node => [node.scrollLeft, node.scrollTop]);
async function scroll(pane, left, top) {
  await pane.evaluate((node, point) => node.scrollTo(...point), [left, top]);
  return offset(pane);
}

test("cycle exact Files snapshots from previews and Find while keeping positions, draft and keyboard ownership", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  const source = panel.locator("#file-source"), preview = panel.locator("#file-preview"), find = page.locator("#find");
  const openFile = name => page.getByRole("button", { name: "Open file " + name, exact: true });
  await prompt.fill("Keep this draft");
  await page.locator("#source").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from(lines("First")) },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from(lines("Second")) },
    { name: "guide.md", mimeType: "text/plain", buffer: Buffer.from(Array.from({ length: 100 }, (_, i) => "## Section " + i + "\n\nParagraph " + i).join("\n\n")) },
  ]);
  await openFile("b.txt").waitFor(); await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(5, 10));
  await openFile("a.txt").click(); const first = await scroll(source, 70, 900);
  await openFile("b.txt").click(); const second = await scroll(source, 35, 450);
  await page.getByRole("button", { name: "Open file guide.md", exact: true }).click(); const rich = await scroll(preview, 0, 700);
  await preview.press("Control+Tab"); await source.getByText(/^First line 1/).waitFor(); await settle(page);
  assert.deepEqual(await offset(source), first); assert.equal(await source.evaluate(node => node === document.activeElement), true);
  await source.press("Control+Shift+Tab"); await preview.waitFor(); await settle(page); assert.deepEqual(await offset(preview), rich);
  await preview.press("Control+f"); await find.locator("input").fill("Paragraph 90");
  await find.locator("input").press("Control+Tab"); await source.getByText(/^First line 1/).waitFor();
  assert.equal(await find.isVisible(), false);
  // Reported repeats must not advance through several files after focus changes.
  await page.keyboard.down("Control"); await page.keyboard.down("Tab"); await page.keyboard.down("Tab");
  await page.keyboard.up("Tab"); await page.keyboard.up("Control");
  await source.getByText(/^Second line 1/).waitFor(); await settle(page); assert.deepEqual(await offset(source), second);
  await source.evaluate(node => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, isComposing: true, bubbles: true })));
  assert.match(await source.textContent(), /^Second line 1/);
  await panel.locator("#file-options").click();
  await panel.getByRole("menuitem", { name: "Copy file contents", exact: true }).press("Control+Tab");
  assert.match(await source.textContent(), /^Second line 1/, "A menu's Tab dismissal must not also cycle Files");
  await prompt.focus(); await prompt.press("Control+Tab"); assert.match(await source.textContent(), /^Second line 1/);
  await panel.getByRole("button", { name: "Enter full view", exact: true }).click();
  await source.press("Control+Shift+Tab"); await source.getByText(/^First line 1/).waitFor();
  await page.setViewportSize({ width: 390, height: 758 });
  await source.press("Control+Tab"); await source.getByText(/^Second line 1/).waitFor();
  const selected = panel.getByRole("tab", { name: "b.txt", exact: true });
  await selected.press("Shift+F10"); await panel.getByRole("menuitem", { name: "Close other tabs", exact: true }).click();
  assert.equal(await panel.getByRole("tab").count(), 1);
  const node = await source.elementHandle();
  await source.press("Control+Tab"); await source.press("Control+Shift+Tab");
  assert.match(await node.textContent(), /^Second line 1/);
  await page.keyboard.press("Control+Alt+b");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep this draft", 5, 10]);
  assert.equal(fixture.exchanges.length, 0); await desktop.close(true);
});

test("project tab cycling reuses ordinary read recovery and does not reread an only tab", options, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Project"); await mkdir(root);
  for (const name of ["a", "b"]) await writeFile(join(root, name + ".txt"), lines(name));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep project draft", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop, commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 });
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await panel.getByRole("treeitem", { name: "a.txt", exact: true }).click(); await source.getByText(/^a line 1/).waitFor();
  const reads = commands.filter(command => command.kind === "previewFile").length;
  await source.press("Control+Tab"); await source.press("Control+Shift+Tab"); await settle(page);
  assert.equal(commands.filter(command => command.kind === "previewFile").length, reads);
  const first = await scroll(source, 20, 1100);
  await panel.getByRole("treeitem", { name: "b.txt", exact: true }).click(); await source.getByText(/^b line 1/).waitFor();
  await writeFile(join(root, "a.txt"), Buffer.from([0, 255]));
  await source.press("Control+Tab");
  await panel.locator("#file-loading").filter({ hasText: /readable|UTF-8|text|preview/i }).waitFor();
  const failed = panel.getByRole("tab", { name: "a.txt", exact: true }); assert.equal(await failed.getAttribute("aria-selected"), "true");
  await failed.press("Control+Tab"); await source.getByText(/^b line 1/).waitFor();
  await writeFile(join(root, "a.txt"), lines("recovered"));
  await source.press("Control+Shift+Tab"); await source.getByText(/^recovered line 1/).waitFor(); await settle(page);
  assert.deepEqual(await offset(source), first);
  // Selecting the current tab is the existing explicit retry gesture.
  await writeFile(join(root, "a.txt"), Buffer.from([0, 255])); await failed.click();
  await panel.locator("#file-loading").filter({ hasText: /readable|UTF-8|text|preview/i }).waitFor();
  const failedReads = commands.filter(command => command.kind === "previewFile").length;
  await writeFile(join(root, "a.txt"), lines("same-tab retry")); await failed.click();
  await source.getByText(/^same-tab retry line 1/).waitFor();
  assert.equal(commands.filter(command => command.kind === "previewFile").length, failedReads + 1);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep project draft");
  assert.deepEqual(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)), []);
  assert.equal(fixture.exchanges.length, 0); await desktop.close(true);
});
