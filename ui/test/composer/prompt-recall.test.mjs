import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("search sent text, cancel back to the same draft, and accept without sending or changing attachments", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const opener = page.getByRole("button", { name: "Search sent prompts", exact: true });
  const panel = page.getByRole("dialog", { name: "Search sent prompts", exact: true });
  const search = panel.getByRole("combobox", { name: "Search sent prompts", exact: true });
  assert.ok(await opener.isDisabled());
  const older = "Plan the release\nInclude the test strategy";
  for (const text of [older, "Review the current changes"]) {
    await prompt.fill(text);
    await prompt.press("Enter");
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" done");
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
  }
  const original = "Keep my unfinished draft";
  await prompt.fill(original);
  await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Current draft attachment") });
  const attachment = page.locator("#selected").getByText("draft.txt", { exact: true });
  await attachment.waitFor();
  await prompt.evaluate(node => node.setSelectionRange(3, 9, "backward"));
  await prompt.press("Control+r");
  await search.fill("release");
  assert.equal(await panel.getByRole("option").count(), 1);
  assert.equal(await prompt.inputValue(), original);
  await search.press("Escape");
  assert.ok(await panel.isHidden());
  assert.equal(await prompt.inputValue(), original);
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]), [3, 9, "backward"]);
  assert.equal(fixture.exchanges.length, 2);

  await page.setViewportSize({ width: 390, height: 700 });
  await opener.click();
  const bounds = await panel.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, JSON.stringify(bounds));
  await search.fill("test strategy");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../prompt-recall.png"), scale: "css" });
  }
  await page.keyboard.down("Enter");
  await panel.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.equal(await prompt.inputValue(), older);
  assert.ok(await attachment.isVisible());
  assert.equal(fixture.exchanges.length, 2);
  await prompt.press("Control+z");
  assert.equal(await prompt.inputValue(), original);

  await prompt.press("Control+r");
  await search.fill("no matching prompt");
  await panel.getByText("No matching prompts", { exact: true }).waitFor();
  await search.press("Enter");
  assert.ok(await panel.isVisible());
  await search.fill("release");
  await search.dispatchEvent("compositionstart");
  await search.press("Enter");
  await search.press("Escape");
  assert.ok(await panel.isVisible());
  assert.equal(await prompt.inputValue(), original);
  await search.dispatchEvent("compositionend");
  await panel.getByRole("button", { name: "Close prompt search" }).focus();
  await page.keyboard.down("Enter");
  await panel.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.equal(fixture.exchanges.length, 2);
  assert.equal(await prompt.inputValue(), original);

  await page.setViewportSize({ width: 1121, height: 758 });
  await prompt.press("Control+r");
  await page.locator("#create").click();
  assert.ok(await panel.isHidden());
  assert.ok(await opener.isDisabled());
  assert.equal(await prompt.inputValue(), "");
  await prompt.fill("Other chat draft");
  await prompt.press("Control+r");
  await panel.getByText("No sent prompts in this chat yet", { exact: true }).waitFor();
  await search.press("Escape");
  assert.equal(await prompt.inputValue(), "Other chat draft");
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});
