import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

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
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep the draft", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Example", path: toNamespacedPath(folder) }],
  })));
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
  assert.ok(await diff.locator(".syntax-2").count() > 0);
  assert.ok(await diff.locator(".syntax-3").count() > 0);
  assert.ok(await diff.locator("section").last().locator(".syntax-4").count() > 0);
  assert.equal(await diff.locator("h4").count(), 3);
  assert.equal(await diff.locator("img, script, a").count(), 0);
  assert.equal(await diff.locator('p[data-old="8"] del').textContent(), '-    show("light");');
  assert.equal(await diff.locator('p[data-new="9"] ins').textContent(), '+    show("dark");');
  assert.equal(await diff.locator('p[data-old="9"]').getAttribute("data-new"), "10");
  assert.equal(await diff.locator("section").last().locator("p").last().textContent(), "\\ No newline at end of file");
  assert.deepEqual(await diff.locator("summary h3").allTextContents(), ["b/src/lib.rs", "b/preview.html"]);
  assert.equal(await diff.locator("summary").first().getAttribute("aria-label"), "b/src/lib.rs, 3 added lines, 2 deleted lines");
  assert.equal(await diff.locator(".diff-stats").first().getAttribute("data-added"), "+3");
  assert.equal(await diff.locator(".diff-stats").first().getAttribute("data-deleted"), "−2");
  assert.equal(await diff.locator(".diff-stats").last().getAttribute("data-added"), "+2");
  assert.equal(await diff.locator(".diff-stats").last().getAttribute("data-deleted"), "−0");
  assert.equal(await diff.locator("summary").first().evaluate(node => {
    const selection = getSelection(), range = document.createRange();
    range.selectNodeContents(node); selection.removeAllRanges(); selection.addRange(range);
    const text = selection.toString(); selection.removeAllRanges(); return text;
  }), "b/src/lib.rs");
  assert.equal(await diff.evaluate(node => getComputedStyle(node).fontSize), "12px");
  assert.equal(await diff.evaluate(node => getComputedStyle(node).lineHeight), "21.6px");
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished)));
      assert.ok(new Set(await diff.locator('[class^="syntax-"]').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).color))).size >= 3);
      const bounds = await preview.boundingBox(), stats = await diff.locator(".diff-stats").first().boundingBox();
      assert.ok(stats.x >= bounds.x && stats.x + stats.width <= bounds.x + bounds.width, "Change counts stay in the visible preview");
      await preview.evaluate(node => { node.scrollLeft = node.scrollWidth; });
      const scrolled = await diff.locator(".diff-stats").first().boundingBox();
      assert.ok(scrolled.x >= bounds.x && scrolled.x + scrolled.width <= bounds.x + bounds.width, "Change counts remain visible after horizontal scrolling");
      await preview.evaluate(node => { node.scrollLeft = 0; });
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `diff-${theme}-${width}.png`), scale: "css" });
    }
  }
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await preview.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in file" });
  await find.fill("+3");
  await panel.getByText("0 results", { exact: true }).waitFor();
  await find.fill("apply(name)");
  assert.match(await panel.locator("#find output").textContent(), /^1 \/ 1 result/);
  const first = diff.locator("summary").filter({ hasText: "src/lib.rs" });
  const second = diff.locator("summary").filter({ hasText: "preview.html" });
  await first.click();
  await panel.getByText("0 results", { exact: true }).waitFor();
  assert.ok(await diff.locator("h4").first().isHidden());
  assert.ok(await diff.locator("h4").last().isVisible());
  await first.press("Enter");
  await panel.getByText("1 / 1 results", { exact: true }).waitFor();
  assert.equal(await first.evaluate(el => el === document.activeElement), true);
  await find.press("Escape");
  await second.click({ modifiers: ["Alt"] });
  assert.equal(await diff.locator("h4:visible").count(), 0);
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
    file("long.diff", "--- before\n+++ after\n@@ -0,0 +1,100 @@\n" + "+context\n".repeat(99) + "+needle\n"),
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
  // Revealing a hidden match updates Find without scrolling away from the header.
  await open("long.diff");
  const header = diff.locator("summary");
  await header.press("Enter");
  await header.press("Control+f");
  await find.fill("needle");
  await panel.getByText("0 results", { exact: true }).waitFor();
  await header.press("Enter");
  await panel.getByText("1 / 1 results", { exact: true }).waitFor();
  assert.ok(await header.evaluate(node => node === document.activeElement));
  assert.equal(await preview.evaluate(node => node.scrollTop), 0);
  await find.press("F3");
  assert.ok(await preview.evaluate(node => node.scrollTop > 0));
  assert.equal(await diff.locator('p[data-new="100"] ins').textContent(), "+needle");
  await find.fill("99"); // Gutter labels are not searchable file text.
  await panel.getByText("0 results", { exact: true }).waitFor();
  await find.press("Escape");
  await open("also.PATCH");
  await diff.waitFor();
  await open("notes.md");
  await preview.getByRole("heading", { name: "README" }).waitFor();
  assert.equal(await diff.count(), 0);
  await page.setViewportSize({ width: 390, height: 758 });
  await preview.press("Escape");
  assert.equal(await panel.getByRole("tab", { name: "notes.md", exact: true }).count(), 0);
  assert.ok(await panel.isVisible());
  await page.keyboard.press("Control+Alt+b");
  await panel.waitFor({ state: "hidden" });
  await open("also.PATCH");
  await diff.waitFor();
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  assert.ok(await first.evaluate(el => {
    const marker = getComputedStyle(el, "::before");
    return marker.backgroundColor === getComputedStyle(el).color && marker.transitionDuration === "0s";
  }));
  await first.press("Space");
  assert.equal(await diff.locator("h4:visible").count(), 1);
  await second.press("Enter");
  await first.click({ modifiers: ["Alt"] });
  assert.equal(await diff.locator("h4:visible").count(), 3);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.locator("#prompt").inputValue(), "Keep the draft");
  assert.deepEqual(reads, ["/project/review.diff"]);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("fold a project diff by keyboard and reopen the changed patch from Files", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const folder = join(profile, "demo");
  const file = join(folder, "review.diff");
  const change = (path, text) => "--- a/" + path + "\n+++ b/" + path + "\n@@ -1 +1 @@\n-before\n+" + text + "\n";
  await mkdir(folder);
  await writeFile(file, change("one.txt", "first") + change("two.txt", "second"));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep typing", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Demo", path: toNamespacedPath(folder) }],
  })));
  const { page, close } = await launch();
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
  await page.setViewportSize({ width: 390, height: 758 });
  const panel = page.locator("#file-viewer");
  const row = panel.getByRole("treeitem", { name: "review.diff" });
  const preview = panel.locator("#file-preview");
  const headers = preview.locator(".diff-preview summary");
  const first = headers.first();
  const last = headers.last();
  const focused = target => target.evaluate(el => el === document.activeElement);
  const visible = () => preview.locator("ins:visible").allTextContents();
  await page.locator("#toggle-panel").click();
  await row.press("Enter");
  await last.waitFor();
  assert.ok(await focused(preview));
  assert.deepEqual(await visible(), ["+first", "+second"]);
  await page.keyboard.press("Tab");
  assert.ok(await focused(first));
  await page.keyboard.press("Enter");
  assert.ok(await focused(first));
  assert.deepEqual(await visible(), ["+second"]);
  await page.keyboard.press("Tab");
  assert.ok(await focused(last));
  await page.keyboard.press("ArrowLeft");
  assert.deepEqual(await visible(), ["+second"]);
  await page.keyboard.press("Space");
  assert.ok(await focused(last));
  assert.deepEqual(await visible(), []);
  await page.keyboard.press("Shift+Tab");
  assert.ok(await focused(first));
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await visible(), []);
  await first.click({ modifiers: ["Alt"] });
  assert.deepEqual(await visible(), ["+first", "+second"]);
  await last.click({ modifiers: ["Alt"] });
  assert.deepEqual(await visible(), []);
  assert.deepEqual(reads, ["/project/review.diff"]);

  // An explicit second tree selection reads the new snapshot, even for a reused header.
  await writeFile(file, change("one.txt", "revised"));
  await row.focus();
  assert.ok(await focused(row));
  await page.keyboard.press("Enter");
  await first.waitFor();
  assert.ok(await focused(preview));
  assert.equal(await headers.count(), 1);
  assert.deepEqual(await visible(), ["+revised"]);
  await page.keyboard.press("Tab");
  assert.ok(await focused(first));
  assert.deepEqual(reads, ["/project/review.diff", "/project/review.diff"]);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep typing");
  assert.equal(fixture.exchanges.length, 0);
  await close(true);
});
