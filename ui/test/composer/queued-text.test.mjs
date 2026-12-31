import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("review clipped queued text with hover, mouse and keyboard without sending it", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const list = page.getByRole("region", { name: "Queued messages" });
  const preview = page.getByRole("dialog", { name: "Queued message preview" });
  const label = list.getByRole("group", { name: /^Preview queued message 1/ });
  const text = "<b>First</b>\n" + "one long passage with context\n".repeat(43) + "last";
  const bounds = async (width) => {
    const box = await preview.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0, JSON.stringify(box));
    assert.ok(box.height <= 384 && box.width <= 433);
  };
  await editor.fill("Plan");
  await editor.press("Enter");
  await page.locator(".answer").getByText("Hello").waitFor();
  await editor.fill(text);
  await editor.press("Control+Enter");
  await editor.fill("Still writing");
  await editor.evaluate(node => node.setSelectionRange(1, 5));
  await label.hover();
  await preview.waitFor();
  assert.equal(await preview.textContent(), text);
  assert.equal(await preview.locator("b").count(), 0);
  assert.ok(await editor.evaluate(node => node === document.activeElement));
  await bounds(1121);
  assert.ok((await preview.boundingBox()).y < (await label.boundingBox()).y);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../queued-text.png"), scale: "css" });
  }
  await preview.hover();
  await editor.hover();
  await preview.waitFor({ state: "hidden" });
  await label.press("Enter");
  await preview.waitFor();
  assert.ok(await preview.evaluate(node => node === document.activeElement));
  await page.keyboard.press("End");
  await page.waitForFunction(() => document.querySelector(".queue-preview").scrollTop > 0);
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  assert.ok(await label.evaluate(node => node === document.activeElement));
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["Still writing", 1, 5]);
  await page.setViewportSize({ width: 390, height: 758 });
  await label.click();
  await preview.waitFor();
  await bounds(390);
  assert.equal(await preview.evaluate(node => node.scrollTop), 0);
  await list.getByRole("button", { name: "Delete queued message 1" }).click();
  assert.ok(await preview.isHidden());
  await editor.fill("Small");
  await editor.press("Control+Enter");
  await label.click();
  assert.ok(await preview.isHidden());
  await list.getByRole("button", { name: "Delete queued message 1" }).click();
  await editor.fill("A lengthy single line ".repeat(24));
  await editor.press("Control+Enter");
  await label.click();
  await preview.waitFor();
  assert.equal(fixture.exchanges.length, 1);
  fixture.finish(" answer");
  await list.waitFor({ state: "hidden" });
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.ok(await preview.isHidden());
  assert.ok(await list.isHidden());
  assert.equal(fixture.exchanges.length, 2);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /long passage/);
  await desktop.close(true);
});
