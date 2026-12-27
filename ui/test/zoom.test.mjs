import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { session } from "./desktop.mjs";

test("zoom, pan and refit a screenshot without changing the other image or the draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.emulateMedia({ reducedMotion: "reduce" });
  const editor = page.getByRole("textbox", { name: "Message" });
  await page.setViewportSize({ width: 1120, height: 760 });
  await editor.fill("Read the small text");
  const screenshot = await page.screenshot({ scale: "css" });
  await page.setViewportSize({ width: 760, height: 576 });
  const crop = await page.screenshot({ scale: "css", clip: { x: 0, y: 0, width: 300, height: 200 } });
  await page.locator("#source").setInputFiles([
    { name: "screen.png", mimeType: "image/png", buffer: screenshot },
    { name: "crop.png", mimeType: "image/png", buffer: crop },
  ]);
  const thumbnail = page.getByRole("button", { name: "screen.png", exact: true });
  const gallery = page.getByRole("dialog", { name: "Image preview" });
  const zoom = gallery.getByRole("button", { name: "Zoom", exact: true });
  const menu = gallery.getByRole("menu");
  const image = gallery.getByRole("img");
  const preset = name => menu.getByRole("menuitem", { name, exact: true });
  const bounds = () => image.boundingBox();
  const near = (value, expected) => assert.ok(Math.abs(value - expected) < 3, value + " near " + expected);
  await thumbnail.click();
  await image.evaluate(node => node.decode());
  near((await bounds()).width, 760);
  assert.equal((await zoom.innerText()).trim(), "Fit");
  await zoom.click();
  assert.equal(await preset("Zoom to fit").getAttribute("aria-current"), "true");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../zoom.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  assert.ok(await menu.isHidden());
  assert.ok(await gallery.isVisible());
  await zoom.click();
  await preset("100%").click();
  assert.ok(await image.evaluate(node => node === document.activeElement));
  let box = await bounds();
  near(box.width, 1120);
  near(box.height, 760);
  await page.keyboard.press("ArrowRight");
  near((await bounds()).x, box.x - 40);
  assert.equal(await image.getAttribute("alt"), "screen.png");
  await page.mouse.move(300, 220);
  await page.mouse.down();
  await page.mouse.move(400, 170, { steps: 3 });
  await page.mouse.up();
  near((await bounds()).x, box.x + 60);
  near((await bounds()).y, box.y - 50);
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => Math.abs(document.querySelector("#image-preview img")
    .getBoundingClientRect().width - 1120) < 3);
  await zoom.click();
  assert.equal(await preset("100%").getAttribute("aria-current"), "true");
  await preset("25%").press("ArrowUp");
  await page.keyboard.press("Enter");
  box = await bounds();
  near(box.x, 0);
  near(box.width, 390);
  assert.equal(await image.getAttribute("tabindex"), null);
  await zoom.click();
  await preset("200%").click();
  near((await bounds()).width, 390 * 5);
  await gallery.getByRole("button", { name: "Next image" }).click();
  await gallery.getByRole("img", { name: "crop.png" }).waitFor();
  near((await bounds()).width, 300);
  assert.equal((await zoom.innerText()).trim(), "Fit");
  await page.keyboard.press("ArrowLeft");
  await gallery.getByRole("img", { name: "screen.png" }).waitFor();
  near((await bounds()).width, 390);
  await page.keyboard.press("Escape");
  await gallery.waitFor({ state: "hidden" });
  assert.ok(await thumbnail.evaluate(node => node === document.activeElement));
  assert.equal(await editor.inputValue(), "Read the small text");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
