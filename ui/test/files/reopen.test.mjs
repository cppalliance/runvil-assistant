import { test } from "node:test";
import assert from "node:assert/strict";
import { session } from "../desktop.mjs";

test("reopen closed files in reverse order without crossing chats or guessing from filenames", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const panel = page.locator("#file-viewer");
  const text = panel.locator("#file-source");
  const close = panel.getByRole("button", { name: "Close tab" });
  const chip = name => page.getByRole("button", { name: "Open file " + name });
  const reopen = () => page.keyboard.press("Control+Shift+t");
  const file = (name, content) => ({ name, mimeType: "text/plain", buffer: Buffer.from(content) });
  await editor.fill("Review these notes");
  await page.locator("#source").setInputFiles([
    file("first.txt", "one"), file("second.txt", "two"), file("lost.txt", "gone"),
  ]);
  await chip("first.txt").click();
  await close.click();
  await chip("second.txt").click();
  await text.press("Control+w");
  await chip("lost.txt").click();
  await text.press("Escape");
  await page.getByRole("button", { name: "Remove attachment" }).last().click();
  await page.locator("#source").setInputFiles(file("lost.txt", "replacement"));
  await chip("lost.txt").waitFor();
  await editor.click();
  await editor.press("Control+n");
  await editor.fill("Unrelated");
  await reopen();
  assert.ok(await panel.isHidden());
  await page.getByRole("button", { name: "Review these notes", exact: true }).click();
  await editor.evaluate(node => node.setSelectionRange(1, 5));
  await reopen();
  assert.equal(await text.textContent(), "two");
  assert.ok(await text.evaluate(node => node === document.activeElement));
  assert.equal(await chip("second.txt").getAttribute("aria-expanded"), "true");
  await reopen();
  assert.equal(await text.textContent(), "one");
  assert.equal(await chip("second.txt").getAttribute("aria-expanded"), "false");
  await reopen();
  assert.equal(await text.textContent(), "one");
  await panel.getByRole("button", { name: "Close second.txt", exact: true }).click();
  assert.equal(await text.textContent(), "one");
  assert.equal(await panel.getByRole("tab", { name: "first.txt", exact: true }).getAttribute("aria-selected"), "true");
  await close.click();
  assert.ok(await panel.isHidden());
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["Review these notes", 1, 5]);
  await page.setViewportSize({ width: 390, height: 758 });
  await editor.press("Control+Shift+t");
  assert.ok(await page.locator("main").evaluate(node => node.inert));
  assert.equal(await text.textContent(), "one");
  await text.press("Escape");
  assert.ok(await chip("first.txt").evaluate(node => node === document.activeElement));
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
