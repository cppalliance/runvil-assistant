import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { session } from "../desktop.mjs";

test("wrap a long line and copy only the original file, even after a clipboard error", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 390, height: 758 });
  await page.evaluate(() => {
    window.copies = [];
    window.blocked = true;
    navigator.clipboard.writeText = async text => {
      if (window.blocked) throw new Error("blocked");
      window.copies.push(text);
    };
  });
  const body = "first line\r\n" + "print('🙂') ".repeat(70) + "\nlast line\n";
  await page.locator("#source").setInputFiles({
    name: "script.txt", mimeType: "text/plain", buffer: Buffer.from(body),
  });
  await page.getByRole("button", { name: "Open file script.txt" }).click();
  const panel = page.getByRole("complementary", { name: "script.txt" });
  const pre = panel.locator("pre");
  const trigger = panel.getByRole("button", { name: "File viewer options" });
  const menu = page.getByRole("menu", { name: "File viewer options" });
  const copy = menu.getByRole("menuitem", { name: "Copy file contents" });
  const save = menu.getByRole("menuitem", { name: "Save a copy…" });
  const wrap = menu.getByRole("menuitemcheckbox", { name: /Word wrap/ });
  const overflow = () => pre.evaluate(node => node.scrollWidth > node.clientWidth + 1);
  const checkFocus = async node => assert.ok(await node.evaluate(el => document.activeElement === el));
  assert.ok(await overflow());
  await trigger.press("Enter");
  await menu.waitFor();
  await checkFocus(copy);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await panel.isVisible());
  await checkFocus(trigger);
  await trigger.press("Enter");
  await page.keyboard.press("ArrowDown");
  await checkFocus(save);
  await page.keyboard.press("ArrowDown");
  await checkFocus(wrap);
  await page.keyboard.press("Enter");
  assert.ok(await menu.isHidden());
  assert.equal(await overflow(), false);
  await trigger.click();
  assert.equal(await wrap.getAttribute("aria-checked"), "true");
  const rect = await menu.boundingBox();
  assert.ok(rect.x > 0 && rect.x + rect.width <= 390);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-options.png"), scale: "css" });
  }
  await copy.click();
  await panel.getByText("Copy failed").waitFor();
  await page.evaluate(() => { window.blocked = false; });
  await trigger.click();
  await copy.click();
  await panel.getByText("Copied", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.copies), [body]);
  await trigger.click();
  await wrap.click();
  assert.ok(await overflow());
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
