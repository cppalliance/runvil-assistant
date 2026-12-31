import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { session } from "../desktop.mjs";

test("hide and reopen the side panel at the same line, then release the tab", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const toggle = page.getByRole("button", { name: "Files", exact: true });
  const opener = page.getByRole("button", { name: "Open file book.txt" });
  const panel = page.locator("#file-viewer");
  const file = panel.locator("#file-source");
  const shortcut = "Control+Alt+b";
  const position = () => file.evaluate(node => [node.scrollLeft, node.scrollTop]);
  assert.ok(await toggle.isVisible());
  await editor.fill("Keep the selection");
  await page.locator("#source").setInputFiles({
    name: "book.txt", mimeType: "text/plain", buffer: Buffer.from(("words ".repeat(70) + "\n").repeat(200)),
  });
  await opener.waitFor();
  await editor.click();
  await editor.evaluate(node => node.setSelectionRange(5, 8));
  await editor.press(shortcut);
  await panel.getByRole("button", { name: "Open project", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await panel.isHidden());
  await opener.click();
  assert.equal(await toggle.getAttribute("aria-pressed"), "true");
  await file.evaluate(node => node.scrollTo(120, 630));
  const expected = await position();
  assert.ok(expected.every(value => value > 0));
  await toggle.click();
  assert.ok(await panel.isHidden());
  assert.equal(await toggle.getAttribute("aria-pressed"), "false");
  assert.equal(await opener.getAttribute("aria-expanded"), "false");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../side-panel.png"), scale: "css" });
  }
  await editor.press(shortcut);
  assert.deepEqual(await position(), expected);
  assert.ok(await editor.evaluate(node => node === document.activeElement));
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["Keep the selection", 5, 8]);
  await file.press("Control+f");
  await page.getByRole("textbox", { name: "Find in file" }).fill("words");
  await page.keyboard.press(shortcut);
  assert.ok(await panel.isHidden());
  assert.ok(await opener.evaluate(node => node === document.activeElement));
  assert.ok(await page.evaluate(() => !CSS.highlights.has("chat-current")));
  await opener.click();
  assert.ok(await panel.isVisible());
  await page.keyboard.press("Escape");
  assert.ok(await panel.isHidden());
  assert.ok(await toggle.isVisible());
  assert.equal(await file.textContent(), "");
  await opener.click();
  assert.deepEqual(await position(), [0, 0]);
  const close = panel.getByRole("button", { name: "Close tab" });
  assert.equal(await close.getAttribute("aria-keyshortcuts"), "Control+W Control+F4");
  await file.press("Control+f");
  const input = page.getByRole("textbox", { name: "Find in file" });
  await input.fill("words");
  await input.press("Control+w");
  assert.ok(await panel.isHidden());
  assert.ok(await input.isHidden());
  assert.equal(await file.textContent(), "");
  assert.ok(await opener.evaluate(node => node === document.activeElement));
  assert.ok(await page.evaluate(() => !CSS.highlights.has("chat-current")));
  await opener.click();
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  await file.press("Control+F4");
  assert.ok(await panel.isHidden());
  assert.ok(await opener.evaluate(node => node === document.activeElement));
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["Keep the selection", 5, 8]);
  await opener.click();
  await file.press(shortcut);
  assert.ok(await panel.isHidden());
  await toggle.click();
  assert.ok(await file.evaluate(node => node === document.activeElement));
  await page.keyboard.press(shortcut);
  await page.locator("#selected").getByRole("button", { name: "Remove attachment" }).click();
  assert.ok(await toggle.isVisible());
  assert.equal(await file.textContent(), "");
  await editor.press(shortcut);
  await panel.getByRole("button", { name: "Open project", exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
