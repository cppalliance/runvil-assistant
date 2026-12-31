import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("copy a full image from the composer, gallery or a sent prompt", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 390, height: 700 });
  await chooseModel(page);
  const editor = page.getByRole("textbox", { name: "Message" });
  const source = page.locator("#source");
  const png = page.locator("#selected").getByRole("button", { name: "screen.png", exact: true });
  const jpg = page.locator("#selected").getByRole("button", { name: "photo.jpg", exact: true });
  const gallery = page.getByRole("dialog", { name: "Image preview" });
  const copy = page.getByRole("menuitem", { name: "Copy image" });
  const error = page.getByText("Could not copy image", { exact: true });
  const rightClick = node => node.click({ button: "right" });
  const expectCopy = async (count, width, height, original) => {
    await page.waitForFunction(n => window.copies.length === n, count);
    const result = await page.evaluate(() => window.copies.at(-1));
    assert.deepEqual(result, { width, height, original, types: ["image/png"] });
  };
  await editor.fill("Review these images");
  const first = await page.screenshot({ scale: "css" });
  const second = await page.screenshot({ scale: "css", type: "jpeg", clip: { x: 0, y: 0, width: 240, height: 180 } });
  await source.setInputFiles([
    { name: "screen.png", mimeType: "image/png", buffer: first },
    { name: "photo.jpg", mimeType: "image/jpeg", buffer: second },
  ]);
  await jpg.waitFor();
  await page.evaluate(() => {
    const original = document.querySelector("#selected img").src;
    window.copies = [];
    Object.defineProperty(navigator, "clipboard", { value: {
      async write([item]) {
        if (window.deny) throw Error("denied");
        const blob = await item.getType("image/png");
        const decoded = await createImageBitmap(blob);
        const reader = new FileReader();
        await new Promise(resolve => { reader.onload = resolve; reader.readAsDataURL(blob); });
        window.copies.push({
          width: decoded.width, height: decoded.height, original: reader.result === original, types: item.types,
        });
        decoded.close();
      },
    } });
  });
  await rightClick(png);
  await copy.waitFor();
  assert.ok(await gallery.isHidden());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../image-copy.png"), scale: "css" });
  }
  await copy.click();
  await expectCopy(1, 390, 700, true);
  await jpg.press("Shift+F10");
  await copy.waitFor();
  assert.ok(await copy.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Enter");
  await expectCopy(2, 240, 180, false);

  await jpg.click();
  const image = gallery.getByRole("img", { name: "photo.jpg" });
  await image.evaluate(node => node.decode());
  await page.keyboard.press("Control+=");
  const zoom = gallery.getByRole("button", { name: "Zoom", exact: true });
  const magnification = await zoom.innerText();
  assert.notEqual(magnification, "Fit");
  await rightClick(image);
  await copy.waitFor();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Escape");
  await copy.waitFor({ state: "hidden" });
  assert.ok(await image.isVisible());
  await page.evaluate(() => { window.deny = true; });
  await rightClick(image);
  await copy.click();
  await error.waitFor();
  await page.evaluate(() => { window.deny = false; });
  await rightClick(image);
  await copy.click();
  await expectCopy(3, 240, 180, false);
  assert.ok(await error.isHidden());
  assert.equal(await zoom.innerText(), magnification);
  await page.keyboard.press("Escape");
  await gallery.waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "Review these images");
  assert.equal(fixture.exchanges.length, 0);

  await editor.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" reviewed");
  await page.getByText("Hello reviewed").waitFor();
  await editor.fill("Another question");
  const sent = page.locator(".question").getByRole("button", { name: "screen.png", exact: true });
  await rightClick(sent);
  await copy.click();
  await expectCopy(4, 390, 700, true);
  assert.equal(await editor.inputValue(), "Another question");
  assert.equal(fixture.exchanges.length, 1);
  await page.evaluate(() => { navigator.clipboard.write = undefined; });
  await sent.dispatchEvent("contextmenu");
  assert.ok(await copy.isHidden());
  await desktop.close(true);
});
