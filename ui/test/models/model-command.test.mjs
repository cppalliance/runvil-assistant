import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("/model replaces just the command, without submitting the draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const prompt = page.getByRole("textbox", { name: "Message" });
  const commands = page.locator("#recent-models");
  const model = page.locator("#model-name");
  const file = { name: "test.txt", mimeType: "text/plain", buffer: Buffer.from("Keep this") };
  await chooseModel(page);
  await page.locator("#source").setInputFiles(file);
  await page.locator("#selected").getByText(file.name).waitFor();
  await prompt.click();
  await prompt.fill("Inspect /models");
  assert.ok(await commands.isHidden());
  await prompt.fill("Inspect /model missing");
  await commands.getByText("No models found").waitFor();
  await prompt.press("Control+n");
  await prompt.press("Control+p");
  assert.ok(await commands.isVisible());
  assert.equal(await prompt.inputValue(), "Inspect /model missing");
  await prompt.press("Enter");
  assert.equal(fixture.exchanges.length, 0);
  await prompt.press("Escape");
  await commands.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Inspect /model missing");
  await page.getByTitle("Select model").click();
  await page.locator("#model").fill("openrouter/vendor/swift");
  await page.locator("#model").press("Enter");
  // Opening the picker discovers its catalog; inline commands reuse those choices.
  const listings = fixture.listings.length;

  const draft = "Read this please";
  await prompt.fill(draft);
  await prompt.evaluate(node => node.setSelectionRange(5, 5));
  await page.keyboard.type("/model");
  await page.getByRole("listbox", { name: "Recent models" }).waitFor();
  await page.keyboard.press("ArrowDown");
  const selected = commands.getByRole("option", { selected: true });
  assert.equal(await selected.textContent(), "openrouter/vendor/fixture");
  await prompt.press("Control+p");
  assert.equal(await selected.textContent(), "openrouter/vendor/swift");
  await prompt.press("Control+n");
  assert.equal(await selected.textContent(), "openrouter/vendor/fixture");
  assert.deepEqual(await prompt.evaluate(node => [
    document.activeElement === node, node.value, node.selectionStart, node.selectionEnd,
  ]), [true, "Read /modelthis please", 11, 11]);
  await page.keyboard.press("Enter");
  await commands.waitFor({ state: "hidden" });
  assert.equal(await model.textContent(), "openrouter/vendor/fixture");
  assert.deepEqual(await prompt.evaluate(node => [
    document.activeElement === node, node.value, node.selectionStart, node.selectionEnd,
  ]), [true, draft, 5, 5]);
  assert.equal(await prompt.getAttribute("aria-activedescendant"), null);
  await prompt.press("End");
  await page.keyboard.type(" /model SWIFT");
  await page.getByRole("listbox", { name: "Matching models" }).waitFor();
  assert.equal(await commands.getByRole("option").count(), 1);
  assert.equal(await selected.textContent(), "openrouter/vendor/swift");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../model-command.png"), scale: "css" });
  }
  await selected.click();
  assert.equal(await prompt.inputValue(), draft + " ");
  assert.equal(await model.textContent(), "openrouter/vendor/swift");
  await prompt.fill("Read this please /model");
  await commands.waitFor();
  await prompt.press("ArrowLeft");
  await commands.waitFor({ state: "hidden" });
  await prompt.fill(draft);
  await page.keyboard.press("Alt+m");
  await page.getByRole("menu", { name: "Recent models" }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(fixture.exchanges.length, 0);
  assert.equal(fixture.listings.length, listings);
  await page.locator("#selected").getByText(file.name).waitFor();
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges[0].model, "vendor/swift");
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /\/model/);
  fixture.finish(" done");
  await page.getByText("Hello done", { exact: true }).waitFor();
  await desktop.close(true);
});
