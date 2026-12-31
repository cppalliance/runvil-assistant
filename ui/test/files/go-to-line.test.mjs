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
