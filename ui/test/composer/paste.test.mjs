import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

// Synthetic events leave the system clipboard alone. A true return means
// the composer allowed the browser's ordinary insertion to proceed.
function pasteText(prompt, text) {
  return prompt.evaluate((node, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    return node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, text);
}

async function checkEditPaste(page, prompt, selected) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { readText: () => new Promise((resolve, reject) => {
        window.clipboardRequest = { resolve, reject };
      }) },
    });
  });
  async function paste() {
    await page.evaluate(() => { window.clipboardRequest = null; });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("menuitem", { name: "Paste" }).click();
    await page.waitForFunction(() => !!window.clipboardRequest);
  }
  const resolve = value => page.evaluate(text => { window.clipboardRequest.resolve(text); }, value);
  const hint = page.getByText("Use Ctrl+V to paste into the message.", { exact: true });
  await prompt.fill("Keep this");
  await paste();
  await page.evaluate(() => { window.clipboardRequest.reject(new Error("denied")); });
  await hint.waitFor();
  await paste();
  await resolve(" line");
  assert.equal(await prompt.inputValue(), "Keep this line");
  assert.ok(await hint.isHidden());
  await prompt.press("Control+z");
  assert.equal(await prompt.inputValue(), "Keep this");

  const long = "Long Edit paste ".repeat(320);
  await paste();
  await resolve(long);
  await selected.getByRole("button", { name: "Show in text field" }).waitFor();
  assert.equal(await prompt.inputValue(), "Keep this");
  await selected.getByRole("button", { name: "Remove pasted text attachment" }).click();
  await paste();
  await prompt.evaluate(node => node.select());
  await resolve("stale selection");
  assert.equal(await prompt.inputValue(), "Keep this");
  await prompt.evaluate(node => node.setSelectionRange(node.value.length, node.value.length));
  await paste();
  await page.keyboard.press("Control+n");
  await prompt.fill("Keep this");
  await resolve(long);
  assert.ok(await selected.isHidden());
  assert.equal(await prompt.inputValue(), "Keep this");
}

test("restore, remove and send long pastes", { skip: process.platform !== "win32", timeout: 40000 }, async t => {
  const { profile, fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.getByRole("textbox", { name: "Message" });
  const selected = page.locator("#selected");
  await chooseModel(page);
  await prompt.fill("Before selection after");
  await prompt.evaluate(node => node.setSelectionRange(7, 16));
  assert.ok(await pasteText(prompt, "Ordinary clipboard text"));
  const text = "  Header\n\n  Body\t".padEnd(5000, "x");
  assert.ok(await pasteText(prompt, text.slice(1)));
  assert.ok(await selected.isHidden());
  assert.equal(await pasteText(prompt, text), false);
  assert.equal(await prompt.inputValue(), "Before selection after");
  const opener = { name: "Open file Pasted text.txt", exact: true };
  const preview = selected.getByRole("button", opener);
  assert.equal(await preview.textContent(), "Header Body ".padEnd(79, "x") + "…");
  const panel = page.getByRole("complementary", { name: "Pasted text.txt" });
  await preview.press("Enter");
  assert.equal(await panel.locator("pre").textContent(), text);
  await page.keyboard.press("Escape");
  assert.ok(await panel.isHidden());
  assert.ok(await preview.evaluate(button => button === document.activeElement));
  assert.ok(await pasteText(prompt, "é".repeat(524_288)));
  assert.equal(await pasteText(prompt, "é".repeat(31_000)), false);
  await selected.getByText("On request", { exact: true }).waitFor();
  await selected.getByRole("button", { name: "Open file Pasted text (2).txt" }).click();
  const second = page.getByRole("complementary", { name: "Pasted text (2).txt" });
  assert.equal(await second.locator("pre").textContent(), "é".repeat(31_000));
  await selected.getByRole("button", { name: "Remove pasted text attachment" }).last().click();
  assert.ok(await second.isHidden());
  assert.equal(await pasteText(prompt, text), false);
  const remove = selected.getByRole("button", { name: "Remove pasted text attachment" });
  assert.equal(await remove.count(), 2);
  assert.equal(await remove.last().getAttribute("aria-description"), "Pasted text (2).txt");
  await remove.last().click();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../paste.png"), scale: "css" });
  }
  await preview.click();
  assert.ok(await panel.isVisible());
  assert.equal(fixture.exchanges.length, 0);
  await selected.getByRole("button", { name: "Show in text field" }).press("Enter");
  assert.ok(await panel.isHidden());
  assert.equal(await page.locator("#file-viewer pre").textContent(), "");
  assert.ok(await selected.isHidden());
  assert.equal(await prompt.inputValue(), "Before " + text + " after");
  assert.ok(await prompt.evaluate(node => node === document.activeElement && node.selectionStart === 5007));
  await prompt.fill("");
  const answer = page.locator(".answer").last();
  const pasted = "Unabridged clipboard text\n".repeat(200);
  assert.equal(await pasteText(prompt, pasted), false);
  await prompt.fill("Explain this paste");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const request = JSON.stringify(fixture.exchanges.at(-1).messages.at(-1));
  assert.match(request, /Attached file: Pasted text\.txt/);
  assert.equal(request.split(JSON.stringify(pasted).slice(1, -1)).length, 2);
  await page.locator(".question .paste").getByText("Pasted text", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Show in text field" }).count(), 0);
  fixture.finish(" pasted");
  await answer.getByText("Hello pasted", { exact: true }).waitFor();
  await page.locator(".question").getByRole("button", opener).click();
  assert.equal(await panel.locator("pre").textContent(), pasted);
  await page.keyboard.press("Escape");
  assert.equal(fixture.exchanges.length, 1);
  await checkEditPaste(page, prompt, selected);
  await desktop.close(true);
  assert.doesNotMatch(await readFile(join(profile, "state", "drafts.json"), "utf8"), /Unabridged clipboard text/);
});
