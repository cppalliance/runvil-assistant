import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { session } from "../desktop.mjs";

test("combine file search filters on literal words without changing chat search", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const text = [
    "Cat catch cat_id cat3 αcat 猫cat cat猫 cat\u0301 (cat) cat",
    "C++17 [c++] XC++",
    "Été été été_ xété Été!",
    "words ".repeat(1500),
  ].join("\n");
  await page.setViewportSize({ width: 390, height: 758 });
  await page.locator("#source").setInputFiles(["code.txt", "copy.txt"].map(name => ({
    name, mimeType: "text/plain", buffer: Buffer.from(text),
  })));
  await page.getByRole("button", { name: "Open file code.txt" }).click();
  await page.keyboard.press("Control+f");
  const input = page.getByRole("textbox", { name: "Find in file" });
  const matchCase = page.getByRole("button", { name: "Match case" });
  const whole = page.getByRole("button", { name: "Whole word" });
  const count = page.locator("#find output");
  const results = async expected => assert.equal(await count.textContent(), expected + " results");
  await input.fill("cat");
  await results("1 / 10");
  await input.press("Enter");
  await results("2 / 10");
  await whole.click();
  await results("1 / 3");
  assert.equal(await whole.getAttribute("aria-pressed"), "true");
  assert.ok(await input.evaluate(node => node === document.activeElement));
  await matchCase.press("Space");
  assert.equal(await matchCase.getAttribute("aria-pressed"), "true");
  await results("1 / 2");
  await input.fill("C++");
  await results("1 / 1");
  await matchCase.click();
  await results("1 / 2");
  await input.fill("été");
  await results("1 / 3");
  await matchCase.click();
  await results("1 / 1");
  await input.fill("cat");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../find-options.png"), scale: "css" });
  }
  await input.fill("words");
  await input.press("Shift+Enter");
  await results("1000 / 1000+");
  const bar = page.locator("#find");
  assert.ok(await bar.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  assert.ok((await input.boundingBox()).width >= 80);
  await input.press("Escape");
  await page.keyboard.press("Control+f");
  assert.equal(await whole.getAttribute("aria-pressed"), "true");
  assert.equal(await matchCase.getAttribute("aria-pressed"), "true");
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => !document.querySelector("main").inert);
  await page.getByRole("textbox", { name: "Message" }).press("Control+f");
  await page.getByRole("textbox", { name: "Find in chat" }).waitFor();
  assert.ok(await whole.isHidden() && await matchCase.isHidden());
  await page.getByRole("button", { name: "Open file copy.txt" }).click();
  await page.keyboard.press("Control+f");
  assert.equal(await whole.getAttribute("aria-pressed"), "false");
  assert.equal(await matchCase.getAttribute("aria-pressed"), "false");
  assert.equal(await input.inputValue(), "");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
