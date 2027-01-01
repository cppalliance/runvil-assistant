import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("regex Find preserves literal filters, reports errors, and stays responsive during costly scans", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.getByRole("textbox", { name: "Message" }).fill("unsent draft");
  await page.locator("#source").setInputFiles({ name: "regex.txt", mimeType: "text/plain", buffer: Buffer.from("Cat cat cat_id 😀\n" + "a".repeat(100_000) + "!") });
  await page.getByRole("button", { name: "Open file regex.txt" }).click();
  await page.keyboard.press("Control+f");
  const input = page.getByRole("textbox", { name: "Find in file" });
  const regex = page.getByRole("button", { name: "Regular expression" });
  const count = async text => page.waitForFunction(expected => document.querySelector("#find output").textContent === expected, text);
  await input.fill("cat");
  await page.getByRole("button", { name: "Whole word" }).click();
  await count("1 / 2 results");
  await regex.click();
  await count("1 / 3 results");
  assert.ok(await page.getByRole("button", { name: "Whole word" }).isDisabled());
  await page.getByRole("button", { name: "Match case" }).click();
  await count("1 / 2 results");
  await input.fill("[");
  await count("Invalid regular expression. Edit your search.");
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  await input.fill("(?=.)|$");
  await count("No non-empty matches");
  await input.fill("(a+)+$");
  await page.waitForFunction(() => document.querySelector("#find output").textContent === "Searching…");
  await input.fill("😀");
  await count("1 / 1 results");
  assert.equal(await page.evaluate(() => [...CSS.highlights.get("chat-match")][0].toString()), "😀");
  await input.fill("(a+)+$");
  await count("Regex search took too long. Edit your search or reopen Find to retry.");
  await input.fill("cat");
  await regex.click();
  await count("1 / 1 results");
  assert.equal(await page.getByRole("button", { name: "Whole word" }).getAttribute("aria-pressed"), "true");
  await regex.click();
  await count("1 / 2 results");
  await input.press("Escape");
  await page.keyboard.press("Control+f");
  await count("1 / 2 results");
  assert.equal(await regex.getAttribute("aria-pressed"), "true");
  for (const [name, width, colorScheme] of [["light-wide", 1440, "light"], ["dark-narrow", 390, "dark"]]) {
    await page.setViewportSize({ width, height: 800 });
    await page.keyboard.press("Control+Comma");
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    await settings.getByRole("button", { name: "Appearance", exact: true }).click();
    await settings.getByRole("combobox", { name: "Appearance" }).selectOption(colorScheme);
    await settings.getByRole("button", { name: "Close settings", exact: true }).click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), colorScheme);
    await input.fill("[");
    await count("Invalid regular expression. Edit your search.");
    assert.ok(await page.locator("#find").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `../find-regex-${name}.png`), scale: "css" });
  }
  assert.equal(await page.getByRole("textbox", { name: "Message" }).inputValue(), "unsent draft");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("regex asset failure explains retry and reopening recovers without replacing query", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.locator("#source").setInputFiles({ name: "retry.txt", mimeType: "text/plain", buffer: Buffer.from("alpha beta") });
  await page.getByRole("button", { name: "Open file retry.txt" }).click();
  await page.keyboard.press("Control+f");
  const input = page.getByRole("textbox", { name: "Find in file" });
  await input.fill("alpha");
  await page.route("**/find-regex-worker.js", route => route.abort());
  await page.getByRole("button", { name: "Regular expression" }).click();
  await page.waitForFunction(() => document.querySelector("#find output").textContent === "Regex search unavailable. Reopen Find to retry.");
  await page.unroute("**/find-regex-worker.js");
  await input.press("Escape");
  await page.keyboard.press("Control+f");
  await page.waitForFunction(() => document.querySelector("#find output").textContent === "1 / 1 results");
  assert.equal(await input.inputValue(), "alpha");
  await desktop.close(true);
});

test("chat regex Return and chat switching cancel pending work while selected text seeds literal Find", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  const prompt = page.locator("#prompt"), log = page.locator("#transcript");
  await prompt.fill("Regex chat owner"); await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" call(x)\n\n" + "Earlier paragraph.\n\n".repeat(40) + "a".repeat(100_000) + "!");
  await page.locator(".answer-actions").waitFor();
  await prompt.fill("Retained draft");
  await prompt.evaluate(node => node.setSelectionRange(2, 7, "backward"));
  await log.evaluate(node => { node.scrollTop = 80; });
  const origin = await log.evaluate(node => node.scrollTop);
  await prompt.press("Control+f");
  const input = page.getByRole("textbox", { name: "Find in chat" });
  await input.fill("(a+)+$");
  await page.getByRole("button", { name: "Regular expression" }).click();
  await page.waitForFunction(() => document.querySelector("#find output").textContent === "Searching…");
  await page.getByRole("button", { name: "Return to reading position", exact: true }).click();
  assert.equal(await log.evaluate(node => node.scrollTop), origin);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), ["Retained draft", 2, 7, "backward"]);
  const paragraph = page.locator(".answer p").first();
  await paragraph.click();
  await paragraph.evaluate(node => {
    const text = node.firstChild, at = text.data.indexOf("call(x)");
    const range = new Range(); range.setStart(text, at); range.setEnd(text, at + 7);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  await page.keyboard.press("Control+f");
  assert.equal(await input.inputValue(), "call(x)");
  assert.equal(await page.getByRole("button", { name: "Regular expression" }).getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator("#find output").textContent(), "1 / 1 results");
  await input.fill("(a+)+$");
  await page.getByRole("button", { name: "Regular expression" }).click();
  await page.waitForFunction(() => document.querySelector("#find output").textContent === "Searching…");
  await page.locator("#create").click();
  assert.ok(await page.locator("#find").isHidden());
  assert.equal(await page.evaluate(() => CSS.highlights.has("chat-match")), false);
  await page.locator("nav .chat").filter({ hasText: "Regex chat owner" }).click();
  assert.equal(await prompt.inputValue(), "Retained draft");
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
