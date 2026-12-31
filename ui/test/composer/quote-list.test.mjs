import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("remove individual draft excerpts with mouse or keyboard while preserving text, attachments and sent quotes", {
  skip: process.platform !== "win32", timeout: 50000,
}, async t => {
  const { launch, fixture } = await session(t), desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const prompt = page.locator("#prompt"), chip = page.locator("#quotes");
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  await prompt.fill("Keep this draft");
  await page.locator("#source").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("First excerpt\nMistaken excerpt\nLast excerpt") });
  await page.getByRole("button", { name: "Open file notes.txt", exact: true }).click();
  async function add(text) {
    await source.click({ position: { x: 8, y: 8 } });
    await source.evaluate((pre, text) => {
      const start = pre.textContent.indexOf(text);
      window.getSelection().setBaseAndExtent(pre.firstChild, start, pre.firstChild, start + text.length);
    }, text);
    await page.locator("#add-quote").click();
    await panel.getByRole("textbox", { name: "Note", exact: true }).press("Enter");
  }
  await add("First excerpt"); await add("Mistaken excerpt"); await add("Last excerpt");
  await page.locator("#toggle-panel").click();
  await prompt.click(); await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  const draft = await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  await chip.getByText("3 selections", { exact: true }).click();
  const preview = chip.locator(".quote-preview");
  await preview.getByRole("button", { name: "Remove selection 2", exact: true }).click();
  assert.ok(await preview.isVisible());
  assert.deepEqual(await preview.locator("span").allTextContents(), ["“notes.txt · Line 1\nFirst excerpt”", "“notes.txt · Line 3\nLast excerpt”"]);
  const last = preview.getByRole("button", { name: "Remove selection 2", exact: true });
  assert.ok(await last.evaluate(node => document.activeElement === node));
  await last.dispatchEvent("keydown", { key: "Enter", repeat: true, bubbles: true });
  await last.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
  assert.equal(await preview.locator(".quote-remove").count(), 2);
  await page.setViewportSize({ width: 390, height: 700 });
  // Reopen at the new viewport to anchor the review next to its current chip.
  await last.press("Escape");
  const label = chip.getByText("2 selections", { exact: true });
  assert.ok(await label.evaluate(node => document.activeElement === node));
  await label.click();
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../quote-list.png"), scale: "css" });
  await preview.getByRole("button", { name: "Remove selection 2", exact: true }).focus();
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.deepEqual(await preview.locator("span").allTextContents(), ["“notes.txt · Line 1\nFirst excerpt”"]);
  await page.keyboard.press("Escape");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), draft);
  assert.equal(await page.locator("#selected .file").count(), 1);
  assert.equal(fixture.exchanges.length, 0);
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const sent = JSON.stringify(fixture.exchanges[0].messages);
  const selectedText = sent.split("Attached file:")[0];
  assert.match(selectedText, /First excerpt/); assert.doesNotMatch(selectedText, /Mistaken excerpt|Last excerpt/);
  assert.match(sent, /Attached file: notes.txt/);
  fixture.finish(" reviewed"); await page.getByText("Hello reviewed", { exact: true }).waitFor();
  const historical = page.locator(".question .quote-chip");
  await historical.getByText("1 selection", { exact: true }).click();
  assert.equal(await historical.locator(".quote-remove").count(), 0);
  assert.equal(await historical.locator(".quote-preview span").textContent(), "“notes.txt · Line 1\nFirst excerpt”");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1121, height: 758 });
  await prompt.fill("Keep next draft");
  await page.getByRole("button", { name: "Open file notes.txt", exact: true }).click();
  await add("Last excerpt");
  await page.locator("#toggle-panel").click();
  await chip.getByText("1 selection", { exact: true }).click();
  await preview.getByRole("button", { name: "Remove selection 1", exact: true }).focus();
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.ok(await chip.isHidden()); assert.ok(await prompt.evaluate(node => document.activeElement === node));
  assert.equal(await prompt.inputValue(), "Keep next draft");
  assert.equal(fixture.exchanges.length, 1);
  await page.reload();
  await page.locator("nav .chat").filter({ hasText: "Keep this draft" }).click();
  await page.waitForFunction(() => document.querySelector("#prompt").value === "Keep next draft");
  assert.ok(await chip.isHidden()); assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
