import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("Go to line previews the open source, restores on Escape and never reads a second copy", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, launch, fixture } = await session(t);
  const root = join(profile, "Runvil");
  const text = Array.from({ length: 500 }, (_, i) => "Row " + (i + 1)).join("\r\n");
  await mkdir(root);
  await writeFile(join(root, "rows.txt"), text);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }], selected: 0,
    items: [{ text: "Keep this draft", model: "openrouter/vendor/fixture", project: "demo" }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const requests = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const { kind, path } = JSON.parse(frame);
      if (["ask", "listFolder", "findFiles", "previewFile"].includes(kind)) requests.push([kind, path]);
      server.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this draft");
  const prompt = page.locator("#prompt");
  const viewer = page.locator("#file-viewer");
  const source = viewer.locator("#file-source");
  const line = viewer.getByRole("textbox", { name: "Go to line" });
  const focused = control => control.evaluate(el => document.activeElement === el);
  const mark = () => page.evaluate(() => Array.from(
    CSS.highlights.get("file-line") ?? [], range => range.toString().trimEnd()));
  const shortcut = { key: "l", code: "KeyL", ctrlKey: true, bubbles: true };
  await prompt.evaluate(el => el.setSelectionRange(5, 9));
  await page.locator("#toggle-panel").click();
  await viewer.getByRole("treeitem", { name: "rows.txt" }).click();
  await source.waitFor();
  await source.focus();
  await source.dispatchEvent("keydown", { ...shortcut, shiftKey: true });
  await source.dispatchEvent("keydown", { ...shortcut, repeat: true });
  assert.ok(await line.isHidden());
  const top = await source.evaluate(el => {
    el.scrollTop = 81;
    return el.scrollTop;
  });
  await page.keyboard.press("Control+l");
  await line.waitFor();
  assert.ok(await focused(line));
  assert.equal(await viewer.locator("#line-count").textContent(), "1–500");
  const box = await viewer.locator("#go-to-line").boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390);
  const dismiss = await viewer.getByRole("button", { name: "Close go to line" }).boundingBox();
  const edge = await source.evaluate(el => el.getBoundingClientRect().left + el.clientWidth);
  assert.ok(dismiss.x + dismiss.width <= edge, "Close stays clear of the source scrollbar");
  await line.fill("241");
  assert.deepEqual(await mark(), ["Row 241"]);
  assert.ok(await source.evaluate(el => el.scrollTop > 1000));
  assert.ok(await focused(line));
  await line.press("Escape");
  assert.ok(await focused(source));
  assert.equal(await source.evaluate(el => el.scrollTop), top);
  assert.deepEqual(await mark(), []);

  await source.press("Control+f");
  const find = viewer.getByRole("textbox", { name: "Find in file" });
  await find.fill("Row 7");
  await find.press("Control+l");
  assert.ok(await find.isHidden());
  for (const value of ["0", "1.5", "2e1", "9007199254740992"]) {
    await line.fill(value);
    await line.press("Enter");
    assert.equal(await line.getAttribute("aria-invalid"), "true");
    assert.ok(await focused(line));
  }
  for (const [value, expected] of [["-501", 1], ["999", 500], [" -2 ", 499], ["-1", 500]]) {
    await line.fill(value);
    assert.deepEqual(await mark(), ["Row " + expected]);
  }
  await line.press("Enter");
  assert.ok(await line.isHidden());
  assert.ok(await focused(source));
  assert.ok(await source.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1));
  assert.equal(await source.textContent(), text);
  assert.ok(await page.locator("#add-quote").isHidden());
  await source.press("Control+f");
  assert.equal(await find.inputValue(), "Row 7");
  assert.deepEqual(await mark(), []);
  await find.press("Escape");
  await source.press("Control+l");
  await line.fill("5");
  await line.press("Control+w");
  assert.ok(await viewer.isHidden());
  assert.deepEqual(await mark(), []);
  assert.deepEqual(await prompt.evaluate(el => [el.value, el.selectionStart, el.selectionEnd]), ["Keep this draft", 5, 9]);

  await page.locator("#source").setInputFiles({
    name: "guide.md", mimeType: "text/plain", buffer: Buffer.from("# Guide\n\nLocal text"),
  });
  await page.getByRole("button", { name: "Open file guide.md" }).click();
  const rich = viewer.locator("#file-preview");
  await rich.focus();
  await rich.dispatchEvent("keydown", shortcut);
  assert.ok(await line.isHidden());
  await viewer.locator("#file-options").click();
  await viewer.locator("#rich-preview").click();
  await source.press("Control+l");
  assert.equal(await line.inputValue(), "");
  assert.equal(await viewer.locator("#line-count").textContent(), "1–3");
  await line.fill("3");
  assert.deepEqual(await mark(), ["Local text"]);
  await viewer.getByRole("button", { name: "Close go to line" }).click();
  assert.ok(await focused(source));
  assert.deepEqual(await mark(), []);
  await source.press("Escape");
  assert.deepEqual(requests, [
    ["listFolder", "/project"], ["previewFile", "/project/rows.txt"], ["listFolder", "/project"],
  ]);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});


test("diff line navigation addresses versions, restores disclosures and rejects missing or ambiguous lines", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { launch, fixture } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const patch = ["--- a/same.ts", "+++ same.ts", "@@ -10,101 +10,101 @@",
    ...Array.from({ length: 100 }, (_, i) => " // context " + i + " x".repeat(80)),
    "-const end = 1;", "+const end = 2;",
    "--- same.ts", "+++ /dev/null", "@@ -40 +0,0 @@", "-old",
    "@@ -40 +0,0 @@", "-again", "@@ -41 +0,0 @@", "-gone", ""].join("\n");
  await page.locator("#source").setInputFiles({ name: "lines.diff", mimeType: "text/plain", buffer: Buffer.from(patch) });
  await page.getByRole("button", { name: "Open file lines.diff" }).click();
  const panel = page.locator("#file-viewer"), preview = panel.locator("#file-preview");
  const bar = panel.locator("#go-to-line"), input = bar.getByRole("textbox", { name: "Go to line" });
  const file = bar.getByLabel("File", { exact: true }), side = bar.getByLabel("Side", { exact: true });
  const details = preview.locator("details"), error = bar.locator("#line-error");
  const mark = () => page.evaluate(() => Array.from(CSS.highlights.get("file-line") ?? [], range => range.toString()));
  await details.first().waitFor();
  await details.evaluateAll(nodes => nodes.forEach(node => { node.open = false; }));
  await preview.focus();
  const origin = await preview.evaluate(node => [node.scrollLeft, node.scrollTop]);
  await preview.press("Control+l");
  await bar.waitFor({ state: "visible", timeout: 3000 }).catch(async cause => {
    assert.fail(JSON.stringify(await page.evaluate(() => ({
      active: document.activeElement?.id,
      source: { hidden: document.querySelector("#file-source").hidden, visible: document.querySelector("#file-source").checkVisibility() },
      preview: { hidden: document.querySelector("#file-preview").hidden, visible: document.querySelector("#file-preview").checkVisibility(), child: document.querySelector("#file-preview").firstElementChild?.className },
      controls: document.querySelector("#line-diff-controls").hidden,
      dialogs: [...document.querySelectorAll("dialog[open], :popover-open")].map(node => node.id),
    }))) + " " + cause.message);
  });
  assert.equal(await input.inputValue(), "");
  assert.deepEqual(await preview.evaluate(node => [node.scrollLeft, node.scrollTop]), origin);
  assert.deepEqual(await file.locator("option").allTextContents(), ["same.ts (1 of 2)", "same.ts (2 of 2)"], await bar.evaluate(node => node.outerHTML));
  assert.equal(await side.inputValue(), "after");
  await input.fill(" 00110 ");
  assert.deepEqual(await mark(), ["+const end = 2;"]);
  assert.ok(await preview.evaluate(node => node.scrollTop > 100));
  await side.selectOption("before");
  assert.deepEqual(await mark(), ["-const end = 1;"]);
  await file.selectOption("1");
  assert.equal(await side.inputValue(), "before");
  assert.ok(await side.isDisabled());
  await input.fill("41");
  assert.deepEqual(await mark(), ["-gone"]);
  assert.deepEqual(await details.evaluateAll(nodes => nodes.map(node => node.open)), [true, true]);
  await input.press("Escape");
  assert.deepEqual(await details.evaluateAll(nodes => nodes.map(node => node.open)), [false, false]);
  assert.deepEqual(await preview.evaluate(node => [node.scrollLeft, node.scrollTop]), origin);
  assert.ok(await preview.evaluate(node => document.activeElement === node));

  await details.nth(1).locator("summary").focus();
  await page.keyboard.press("Control+l");
  assert.equal(await file.inputValue(), "1");
  await input.fill("40"); await input.press("Enter");
  assert.equal(await error.textContent(), "Line appears in more than one hunk");
  assert.ok(await input.evaluate(node => document.activeElement === node));
  await input.fill("42"); await input.press("Enter");
  assert.equal(await error.textContent(), "Line is not included in this patch");
  for (const invalid of ["", "0", "-1", "+41", "1.5", "2e1", "9007199254740992"]) {
    await input.fill(invalid); await input.press("Enter");
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    assert.ok(await bar.isVisible());
  }
  await input.fill("41"); await input.press("Enter");
  assert.ok(await bar.isHidden());
  assert.ok(await details.nth(1).evaluate(node => node.open));
  assert.equal(await page.evaluate(() => CSS.highlights.has("file-line")), false);

  await preview.press("Control+f");
  const find = panel.getByRole("textbox", { name: "Find in file" });
  await find.fill("gone");
  const found = await preview.evaluate(node => node.scrollTop);
  await find.press("Control+l");
  assert.ok(await find.isHidden());
  assert.equal(await preview.evaluate(node => node.scrollTop), found);
  await file.selectOption("0"); await input.fill("110");
  await details.first().locator("summary").click();
  assert.ok(await bar.isHidden());
  assert.equal(await details.first().evaluate(node => node.open), false);
  await preview.focus(); await preview.press("Control+f");
  assert.equal(await find.inputValue(), "gone");
  await find.press("Escape");

  for (const theme of ["light", "dark"]) for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await preview.focus(); await preview.press("Control+l");
    await file.selectOption("0"); await input.fill("110");
    const bounds = await bar.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `diff-line-${theme}-${width}.png`), scale: "css" });
    await input.press("Escape");
  }
  await page.emulateMedia({ forcedColors: "active" });
  await preview.focus(); await preview.press("Control+l");
  await input.fill("110");
  assert.ok(await input.isVisible());
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "diff-line-forced-colors.png"), scale: "css" });
  await input.press("Escape");
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 780, height: 1000 });
  const ratio = await page.evaluate(() => devicePixelRatio);
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await page.waitForFunction(({ ratio, scale }) => Math.abs(devicePixelRatio / ratio - scale) < 0.02, { ratio, scale: percent / 100 });
  }
  await preview.focus(); await preview.press("Control+l");
  await input.fill("110");
  const zoomed = await bar.boundingBox();
  assert.ok(zoomed.x >= 0 && zoomed.x + zoomed.width <= await page.evaluate(() => innerWidth) + 1);
  const dismiss = await bar.getByRole("button", { name: "Close go to line" }).boundingBox();
  assert.ok(dismiss.x >= 0 && dismiss.y >= 0 && dismiss.x + dismiss.width <= await page.evaluate(() => innerWidth));
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "diff-line-200.png"), scale: "css" });
  await input.press("Escape");
  await page.keyboard.press("Control+0");
  await page.waitForFunction(ratio => Math.abs(devicePixelRatio - ratio) < 0.02, ratio);
  await preview.focus(); await preview.press("Control+l");
  await input.fill("110");
  await preview.evaluate(node => node.replaceChildren(document.createTextNode("Replacement")));
  await input.fill("41");
  assert.ok(await bar.isHidden());
  assert.deepEqual(await mark(), []);
  await preview.focus(); await preview.press("Control+w");
  await page.locator("#source").setInputFiles({ name: "single.diff", mimeType: "text/plain",
    buffer: Buffer.from("--- /dev/null\n+++ single.ts\n@@ -0,0 +1 @@\n+const only = 1;\n") });
  await page.getByRole("button", { name: "Open file single.diff" }).click();
  await preview.locator("details").waitFor();
  await preview.focus(); await preview.press("Control+l");
  await bar.waitFor();
  assert.ok(await bar.locator("#line-file-label").isHidden());
  assert.equal(await side.inputValue(), "after");
  assert.ok(await side.isDisabled());
  await input.fill("1");
  assert.deepEqual(await mark(), ["+const only = 1;"]);
  await bar.getByRole("button", { name: "Close go to line" }).click();
  assert.ok(await bar.isHidden());
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
