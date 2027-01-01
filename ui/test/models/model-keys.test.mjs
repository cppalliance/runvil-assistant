import { test } from "node:test";
import assert from "node:assert/strict";
import { session } from "../desktop.mjs";

test("open the model picker without losing a draft or changing a live turn", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const prompt = page.getByRole("textbox", { name: "Message" });
  const picker = page.locator("#picker");
  const model = page.getByRole("textbox", { name: "Runvil model" });
  const open = () => page.keyboard.press("Control+Shift+m");
  const draft = "Try this on another model";
  const checkDraft = async () => {
    await picker.waitFor({ state: "hidden" });
    assert.deepEqual(await prompt.evaluate(node => [
      document.activeElement === node, node.value, node.selectionStart, node.selectionEnd,
    ]), [true, draft, 4, 8]);
  };
  await prompt.click();
  await prompt.fill(draft);
  await prompt.evaluate(node => node.setSelectionRange(4, 8));
  await open();
  await model.fill("openrouter/vendor/swift");
  await page.keyboard.press("Escape");
  await checkDraft();
  await open();
  assert.equal(await model.inputValue(), "");
  await model.fill("openrouter/vendor/fixture");
  await model.press("Enter");
  await checkDraft();
  await open();
  await model.fill("openrouter/vendor/swift");
  await model.press("Enter");
  await checkDraft();
  await open();
  const search = page.getByRole("combobox", { name: "Search models" });
  await search.fill("vendor/fixture");
  await picker.getByRole("option").filter({ hasText: "vendor/fixture" }).waitFor();
  await page.keyboard.press("Enter");
  await checkDraft();
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/fixture");
  assert.equal(fixture.exchanges.length, 0);
  assert.equal(fixture.exchanges.length, 0);

  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await open();
  assert.ok(await picker.isHidden());
  assert.equal(fixture.exchanges[0].model, "vendor/fixture");
  fixture.finish(" done");
  await page.getByText("Hello done", { exact: true }).waitFor();
  await open();
  await picker.waitFor();
  await page.keyboard.press("Escape");
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
