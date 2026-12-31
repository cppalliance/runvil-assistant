import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("preview the original text snapshot without sharing or changing the draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const composer = page.locator("#selected");
  const panel = page.getByRole("complementary", { name: "notes.txt" });
  const open = composer.getByRole("button", { name: "Open file notes.txt" });
  const source = panel.locator("pre");
  const close = panel.getByRole("button", { name: "Close tab" });
  const prompt = page.getByRole("textbox", { name: "Message" });
  const draft = "Summarize the notes";
  await prompt.fill(draft);
  await prompt.evaluate(node => node.setSelectionRange(10, 13));
  const text = "<script>throw 'private text'</script>\n" + "long entry\n".repeat(7500) + "final row";
  const file = { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from(text) };
  const attach = () => page.locator("#source").setInputFiles(file);
  await attach();
  await open.waitFor();
  assert.match(await composer.locator(".on-request").getAttribute("title"), /Plugins can request permission/);
  await open.press("Enter");
  await panel.waitFor();
  assert.equal(await source.textContent(), text);
  assert.equal(await source.locator("*").count(), 0);
  assert.equal(await open.getAttribute("aria-expanded"), "true");
  const chat = await page.locator("main").boundingBox();
  const viewer = await panel.boundingBox();
  assert.ok(viewer.width > 300 && Math.abs(viewer.x - chat.x - chat.width) < 1);
  await source.press("End");
  await page.waitForFunction(node => node.scrollTop > 0, await source.elementHandle());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../text-viewer.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert.ok(await open.evaluate(node => document.activeElement === node));
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    [draft, 10, 13]);
  await open.click();
  await composer.getByRole("button", { name: "Remove attachment" }).click();
  await panel.waitFor({ state: "hidden" });
  assert.equal(await page.locator("#file-viewer pre").textContent(), "");
  assert.equal(fixture.exchanges.length, 0);
  await attach();
  await open.waitFor();
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" there");
  await page.getByText("Hello there", { exact: true }).waitFor();
  await page.locator(".question").getByRole("button", { name: "Open file notes.txt" }).click();
  await panel.waitFor();
  assert.equal(await source.textContent(), text);
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  // At fractional display scales the viewport can span part of a CSS pixel.
  const narrow = await panel.boundingBox();
  assert.ok(Math.abs(narrow.x) < 1 && Math.abs(narrow.x + narrow.width - 390) < 1);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../text-viewer-narrow.png"), scale: "css" });
  }
  await close.click();
  assert.ok(await prompt.isVisible());
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator(".question").getByRole("button", { name: "Open file notes.txt" }).click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  assert.ok(await panel.isHidden());
  assert.equal(await page.locator("#file-viewer pre").textContent(), "");
  assert.equal(fixture.exchanges.length, 1);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /private text|final row/);
  await desktop.close(true);
});
