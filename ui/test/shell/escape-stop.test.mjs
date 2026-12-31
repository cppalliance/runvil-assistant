import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { chooseModel, session } from "../desktop.mjs";

test("Escape stops just the active reply after other controls have dismissed", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const editor = page.getByRole("textbox", { name: "Message" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const sidebar = page.getByRole("navigation");
  const queue = page.getByRole("region", { name: "Queued messages" });
  const escape = () => page.keyboard.press("Escape");
  const stillRunning = async () => {
    assert.ok(await stop.isEnabled());
    assert.equal(await stop.getAttribute("aria-keyshortcuts"), "Escape");
  };
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();

  await editor.fill("Active request");
  await editor.press("Enter");
  await live();
  await stillRunning();
  await editor.press("Control+n");
  await editor.fill("Leave the other chat alone");
  await escape();
  await page.getByText("Working in another chat", { exact: true }).waitFor();
  await sidebar.getByRole("button", { name: "Active request" }).click();
  await stillRunning();
  await editor.fill("Later");
  await editor.press("Control+Enter");
  await queue.getByText("Later").waitFor();
  await editor.fill("Keep my draft");
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).waitFor();
  await escape();
  await page.getByRole("menuitem", { name: "Rename" }).waitFor({ state: "hidden" });
  await stillRunning();
  await editor.press("Control+k");
  await page.locator("#query").waitFor();
  await escape();
  await page.locator("#query").waitFor({ state: "hidden" });
  await stillRunning();
  await page.setViewportSize({ width: 390, height: 680 });
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await sidebar.waitFor();
  await escape();
  await sidebar.waitFor({ state: "hidden" });
  await stillRunning();

  await editor.press("Control+f");
  await page.locator("#find").waitFor();
  // Back-to-back key presses in one task avoid depending on runner speed.
  await page.evaluate(() => {
    for (let i = 0; i < 2; i++) {
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    }
  });
  await page.locator("#find").waitFor({ state: "hidden" });
  await stillRunning();
  await delay(550);
  await editor.press("Shift+Escape");
  await editor.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await editor.dispatchEvent("keydown", { key: "Escape", repeat: true });
  await stillRunning();
  await delay(550);
  await editor.press("Escape");
  await page.getByText("Stopped", { exact: true }).waitFor();
  await queue.getByText("Queue paused because you interrupted").waitFor();
  assert.equal(await editor.inputValue(), "Keep my draft");
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(await page.locator("#send").getAttribute("aria-keyshortcuts"), "Enter");
  assert.equal(await page.locator("#send").getAttribute("aria-label"), "Send");

  await editor.press("Control+n");
  await chooseModel(page);
  fixture.requestCommands({ path: "/probe.txt" });
  await editor.fill("Check first");
  await editor.press("Enter");
  const deny = page.getByRole("button", { name: "Deny", exact: true });
  await deny.waitFor();
  assert.equal(await stop.getAttribute("aria-keyshortcuts"), null);
  await deny.press("Escape");
  await editor.press("Escape");
  await deny.click();
  await live();
  await stillRunning();
  await editor.press("Escape");
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Check first");
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});
