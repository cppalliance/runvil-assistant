import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("reorder selected screenshots with the existing image menu and send the exact chosen order", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const editor = page.locator("#prompt"), source = page.locator("#source"), selected = page.locator("#selected");
  const gallery = page.getByRole("dialog", { name: "Image preview" });
  const earlier = page.getByRole("menuitem", { name: "Move image earlier", exact: true });
  const later = page.getByRole("menuitem", { name: "Move image later", exact: true });
  const copy = page.getByRole("menuitem", { name: "Copy image", exact: true });
  const png = await page.screenshot({ scale: "css", clip: { x: 0, y: 0, width: 100, height: 80 } });
  const jpg = await page.screenshot({ scale: "css", type: "jpeg", clip: { x: 0, y: 0, width: 120, height: 90 } });
  const urls = ["data:image/png;base64," + png.toString("base64"), "data:image/jpeg;base64," + jpg.toString("base64")];
  await editor.fill("Compare before and after");
  await editor.press("Control+End"); await editor.press("X");
  await source.setInputFiles([
    { name: "before.png", mimeType: "image/png", buffer: png },
    { name: "context.txt", mimeType: "text/plain", buffer: Buffer.from("Keep the exact context") },
    { name: "after.jpg", mimeType: "image/jpeg", buffer: jpg },
  ]);
  const before = selected.getByRole("button", { name: "before.png", exact: true });
  const after = selected.getByRole("button", { name: "after.jpg", exact: true });
  await after.waitFor();
  await editor.evaluate(node => node.setSelectionRange(3, 8, "backward"));
  await after.press("Shift+F10");
  await earlier.waitFor();
  assert.ok(await copy.isEnabled()); assert.ok(await later.isDisabled());
  assert.ok(await gallery.isHidden());
  await page.keyboard.press("ArrowDown");
  assert.ok(await earlier.evaluate(node => document.activeElement === node));
  await page.keyboard.press("Enter");
  assert.deepEqual(await selected.locator("img").evaluateAll(images => images.map(image => image.src)), urls.toReversed());
  assert.ok(await after.evaluate(node => document.activeElement === node));
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    ["Compare before and afterX", 3, 8, "backward"]);
  await after.press("Shift+F10"); await earlier.waitFor();
  assert.ok(await earlier.isDisabled()); assert.ok(await later.isEnabled());
  await page.keyboard.press("Escape");
  assert.ok(await after.evaluate(node => document.activeElement === node));
  await editor.focus(); await editor.press("Control+z");
  assert.equal(await editor.inputValue(), "Compare before and after");
  await selected.locator(".file").getByRole("button", { name: "Remove attachment", exact: true }).click();
  await page.getByRole("button", { name: "Undo attachment removal", exact: true }).waitFor();
  await after.click({ button: "right" }); await later.click();
  assert.ok(await page.getByRole("button", { name: "Undo attachment removal", exact: true }).isHidden());
  assert.deepEqual(await selected.locator("img").evaluateAll(images => images.map(image => image.src)), urls);
  await page.evaluate(() => { window.savedWrite = navigator.clipboard.write; navigator.clipboard.write = undefined; });
  await page.setViewportSize({ width: 390, height: 700 });
  await before.click({ button: "right" }); await later.waitFor();
  assert.ok(await copy.isDisabled()); assert.ok(await earlier.isDisabled());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../image-order.png"), scale: "css" });
  }
  await later.click();
  await page.evaluate(() => { navigator.clipboard.write = window.savedWrite; });
  assert.deepEqual(await selected.locator("img").evaluateAll(images => images.map(image => image.src)), urls.toReversed());
  await after.click();
  await gallery.getByRole("img", { name: "after.jpg" }).waitFor();
  await gallery.getByRole("img", { name: "after.jpg" }).click({ button: "right" });
  await copy.waitFor(); assert.ok(await earlier.isHidden()); assert.ok(await later.isHidden());
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await gallery.waitFor({ state: "hidden" });
  await editor.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const content = fixture.exchanges[0].messages.at(-1).content;
  assert.deepEqual(content.filter(block => block.type === "image_url").map(block => block.image_url.url), urls.toReversed());
  assert.ok(!JSON.stringify(content).includes("Keep the exact context"));
  fixture.finish(" reviewed"); await page.getByText("Hello reviewed", { exact: true }).waitFor();
  await page.locator(".question").getByRole("button", { name: "after.jpg", exact: true }).click({ button: "right" });
  await copy.waitFor(); assert.ok(await earlier.isHidden()); assert.ok(await later.isHidden());
  await page.keyboard.press("Escape");
  await desktop.close(true);
});
