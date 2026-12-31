import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

const lines = prefix => Array.from({ length: 300 }, (_, i) => prefix + " line " + String(i + 1) + " · " + "wide ".repeat(40)).join("\n");
const frames = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const offset = pane => pane.evaluate(node => [node.scrollLeft, node.scrollTop]);
const scroll = async (pane, left, top) => {
  await pane.evaluate((node, point) => node.scrollTo(...point), [left, top]);
  return offset(pane);
};

test("attachment tab reading positions survive switching, Find, source/rendered views and reopening", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.locator("#prompt"), panel = page.locator("#file-viewer");
  const source = panel.locator("#file-source"), preview = panel.locator("#file-preview");
  const chip = name => page.getByRole("button", { name: "Open file " + name, exact: true });
  const tab = name => panel.getByRole("tab", { name, exact: true });
  await editor.fill("Keep this draft");
  await page.locator("#source").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from(lines("A")) },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from(lines("B")) },
    { name: "guide.md", mimeType: "text/plain", buffer: Buffer.from(Array.from({ length: 150 }, (_, i) => "## Section " + i + "\n\nParagraph " + i + ".\n").join("\n")) },
  ]);
  await chip("a.txt").click(); const first = await scroll(source, 70, 900);
  await chip("b.txt").click(); const second = await scroll(source, 35, 450);
  await tab("a.txt").click(); await frames(page); assert.deepEqual(await offset(source), first);
  await tab("b.txt").click(); await frames(page); assert.deepEqual(await offset(source), second);
  await tab("a.txt").click(); await source.press("Control+f");
  await page.getByRole("textbox", { name: "Find in file", exact: true }).fill("A line 240");
  await frames(page); const found = await offset(source); assert.ok(found[1] > 900);
  await page.keyboard.press("Escape");
  await tab("b.txt").click(); await tab("a.txt").click(); await frames(page);
  assert.deepEqual(await offset(source), found);
  await chip("guide.md").click(); await preview.waitFor();
  const rich = await scroll(preview, 0, 750);
  await tab("a.txt").click(); await tab("guide.md").click(); await frames(page);
  assert.deepEqual(await offset(preview), rich);
  await panel.locator("#file-options").click(); await panel.locator("#rich-preview").click();
  await source.waitFor(); const plain = await scroll(source, 0, 1200);
  await tab("b.txt").click(); await tab("guide.md").click(); await frames(page);
  assert.deepEqual(await offset(source), plain);
  await panel.locator("#file-options").click(); await panel.locator("#rich-preview").click(); await frames(page);
  assert.deepEqual(await offset(preview), rich, "Returning to rendered Markdown keeps its own reading position");
  await panel.locator("#file-options").click(); await panel.locator("#rich-preview").click(); await frames(page);
  assert.deepEqual(await offset(source), plain, "Returning to source keeps its separate reading position");
  await source.press("Control+w"); await page.keyboard.press("Control+Shift+t"); await frames(page);
  assert.deepEqual(await offset(source), plain);
  assert.equal(await editor.inputValue(), "Keep this draft"); assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("project tabs keep position after fresh reads, clamp shortened files and recover after a failed read", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Project"); await mkdir(root);
  for (const name of ["a", "b"]) await writeFile(join(root, name + ".txt"), lines(name));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep draft", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  const tab = name => panel.getByRole("tab", { name, exact: true });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await panel.getByRole("treeitem", { name: "a.txt", exact: true }).click();
  await source.getByText(/^a line 1/).waitFor(); const first = await scroll(source, 20, 1100);
  await panel.getByRole("treeitem", { name: "b.txt", exact: true }).click();
  await source.getByText(/^b line 1/).waitFor();
  await writeFile(join(root, "a.txt"), lines("fresh"));
  await tab("a.txt").click(); await source.getByText(/^fresh line 1/).waitFor(); await frames(page);
  assert.deepEqual(await offset(source), first);
  await tab("b.txt").click(); await source.getByText(/^b line 1/).waitFor();
  await writeFile(join(root, "a.txt"), Buffer.from([0, 255]));
  await tab("a.txt").click(); await panel.locator("#file-loading").filter({ hasText: /readable|UTF-8|text|preview/i }).waitFor();
  await tab("b.txt").click(); await source.getByText(/^b line 1/).waitFor();
  await writeFile(join(root, "a.txt"), lines("recovered"));
  await tab("a.txt").click(); await source.getByText(/^recovered line 1/).waitFor(); await frames(page);
  assert.deepEqual(await offset(source), first);
  await tab("b.txt").click(); await source.getByText(/^b line 1/).waitFor();
  await writeFile(join(root, "a.txt"), "Short fresh file");
  await tab("a.txt").click(); await source.getByText("Short fresh file", { exact: true }).waitFor(); await frames(page);
  assert.deepEqual(await offset(source), [0, 0]);
  assert.equal(fixture.exchanges.length, 0); await desktop.close(true);
});
