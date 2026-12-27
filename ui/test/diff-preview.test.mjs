import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session } from "./desktop.mjs";

test("inspect unified changes from a project or attachment without resolving patch paths", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const patch = [
    "diff --git a/src/lib.rs b/src/lib.rs",
    "index 1010101..4040404 100644",
    "--- a/src/lib.rs", "+++ b/src/lib.rs", "@@ -7,3 +7,4 @@ fn theme() {",
    '     let name = "Runvil";', '-    show("light");', '+    apply(name);',
    '+    show("dark");', " }",
    "@@ -20 +21 @@",
    "-// Placeholder", "+// Ready",
    "--- /dev/null", "+++ b/preview.html", "@@ -0,0 +1,2 @@",
    '+<img src="https://example.invalid/">', "+--- text", "\\ No newline at end of file", "",
  ].join("\r\n");
  const folder = join(profile, "demo");
  await mkdir(folder);
  await writeFile(join(folder, "review.diff"), patch);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    items: [{ text: "Keep the draft", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Example", path: toNamespacedPath(folder) }],
  }));
  const desktop = await launch();
  const { page } = desktop;
  const reads = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "previewFile") reads.push(command.path);
      server.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  await page.locator("#toggle-panel").click();
  await page.getByRole("treeitem", { name: "review.diff" }).click();
  const panel = page.locator("#file-viewer");
  const preview = panel.locator("#file-preview");
  const source = panel.locator("#file-source");
  const rich = panel.locator("#rich-preview");
  const options = panel.locator("#file-options");
  const diff = preview.locator(".diff-preview");
  await diff.waitFor();
  assert.equal(await diff.locator("section").count(), 2);
  assert.equal(await diff.locator("h4").count(), 3);
  assert.equal(await diff.locator("img, script, a").count(), 0);
  assert.equal(await diff.locator('p[data-old="8"] del').textContent(), '-    show("light");');
  assert.equal(await diff.locator('p[data-new="9"] ins').textContent(), '+    show("dark");');
  assert.equal(await diff.locator('p[data-old="9"]').getAttribute("data-new"), "10");
  assert.equal(await diff.locator("section").last().locator("p").last().textContent(), "\\ No newline at end of file");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../diff.png"), scale: "css" });
  }
  await preview.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in file" });
  await find.fill("apply(name)");
  assert.match(await panel.locator("#find output").textContent(), /^1 \/ 1 result/);
  await find.press("Escape");
  await options.click();
  await panel.getByRole("menuitem", { name: "Copy file contents" }).click();
  assert.equal(await page.evaluate(() => window.copied), patch);
  await options.click();
  await rich.click();
  assert.ok(await source.isVisible());
  assert.equal(await source.textContent(), patch);
  await options.click();
  await rich.click();
  await diff.waitFor();
  await panel.getByRole("button", { name: "Close tab" }).click();

  const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  const malformed = "--- before\n+++ after\n@@ -1,2 +1 @@\n-old\n+new";
  const big = "--- before\n+++ after\n@@ -1 +1 @@\n-old\n+" + "x".repeat(65536);
  await page.locator("#source").setInputFiles([
    file("broken.patch", malformed), file("large.diff", big), file("also.PATCH", patch),
    file("notes.md", "# README"),
  ]);
  const open = name => page.getByRole("button", { name: "Open file " + name, exact: true }).click();
  for (const [name, text] of [["broken.patch", malformed], ["large.diff", big]]) {
    await open(name);
    assert.ok(await source.isVisible());
    assert.equal(await source.textContent(), text);
    await options.click();
    assert.ok(await rich.isHidden());
    await page.keyboard.press("Escape");
  }
  await open("also.PATCH");
  await diff.waitFor();
  await open("notes.md");
  await preview.getByRole("heading", { name: "README" }).waitFor();
  assert.equal(await diff.count(), 0);
  await page.setViewportSize({ width: 390, height: 758 });
  await preview.press("Escape");
  await open("also.PATCH");
  await diff.waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.locator("#prompt").inputValue(), "Keep the draft");
  assert.deepEqual(reads, ["/project/review.diff"]);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
