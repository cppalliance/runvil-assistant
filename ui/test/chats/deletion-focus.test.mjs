import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "../desktop.mjs";

test("Delete focus guards held opener keys and restores a usable chat control on cancel", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "" && !document.getElementById("prompt")?.readOnly, undefined, { polling: 100 });
  const prompt = page.locator("#prompt"), dialog = page.locator("#delete-chat");
  await prompt.fill("Delete target");
  await page.getByRole("button", { name: "Delete target", exact: true }).waitFor();
  await prompt.press("Control+n");
  await prompt.fill("Keep draft");
  await page.getByRole("button", { name: "Keep draft", exact: true }).waitFor();
  const target = page.getByRole("button", { name: "Delete target", exact: true });
  await target.click({ button: "right" });
  const remove = page.getByRole("menuitem", { name: "Delete", exact: true });
  await remove.focus(); await page.keyboard.down("Enter");
  await dialog.waitFor();
  const confirm = dialog.getByRole("button", { name: "Delete", exact: true });
  assert.equal(await confirm.evaluate(el => el === document.activeElement), true);
  await confirm.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await confirm.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await page.keyboard.up("Enter");
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await target.count(), 1);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.matches(".options"));
  await target.click({ button: "right" }); await remove.click();
  await page.locator(".chat-row:has(button.chat:text-is('Delete target')) .options").evaluate(el => { el.hidden = true; });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.matches("nav button") && document.activeElement.checkVisibility());
  assert.equal(await prompt.inputValue(), "Keep draft");
  await desktop.close(true);
});
