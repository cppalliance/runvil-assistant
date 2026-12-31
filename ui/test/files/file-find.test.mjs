import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { session } from "../desktop.mjs";

test("find in the visible file without changing the chat query or draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const panel = page.locator("#file-viewer");
  const source = page.locator("#file-source");
  const input = page.getByRole("textbox", { name: "Find in file" });
  const chat = page.getByRole("textbox", { name: "Find in chat" });
  const count = page.locator("#find output");
  const focus = node => node.evaluate(el => el === document.activeElement);
  const hit = () => page.evaluate(() => Array.from(
    CSS.highlights.get("chat-current") ?? [], range => range.toString()));
  const file = (name, data) => ({ name, mimeType: "text/plain", buffer: Buffer.from(data) });
  const text = "Budget (2)\n" + "omit\n".repeat(3000) + "x".repeat(2000) + "BUDGET (2)";
  await editor.fill("Keep my question");
  await page.locator("#source").setInputFiles([
    file("report.txt", text), file("intro.md", "# Report\n\nCheck **this** passage"),
  ]);
  const open = page.getByRole("button", { name: "Open file report.txt" });
  await open.waitFor();
  // Activate the editor after the asynchronous native file selection.
  await editor.click();
  await editor.evaluate(node => node.setSelectionRange(5, 7));
  await editor.press("Control+f");
  await chat.fill("session query");
  await chat.press("Escape");
  await open.click();
  await page.keyboard.press("Control+f");
  await input.waitFor();
  assert.equal(await input.inputValue(), "");
  assert.ok(await focus(input));
  await input.fill("budget (2)");
  assert.equal(await count.textContent(), "1 / 2 results");
  assert.deepEqual(await hit(), ["Budget (2)"]);
  await input.press("F3");
  assert.deepEqual(await hit(), ["BUDGET (2)"]);
  assert.ok(await source.evaluate(node => node.scrollTop > 0 && node.scrollLeft > 0));
  await input.press("Shift+F3");
  assert.equal(await count.textContent(), "1 / 2 results");
  await input.press("ArrowUp");
  assert.equal(await count.textContent(), "2 / 2 results");
  await input.press("ArrowDown");
  assert.equal(await count.textContent(), "1 / 2 results");
  await input.fill("omit");
  assert.equal(await count.textContent(), "1 / 1000+ results");
  await input.press("Shift+Enter");
  assert.equal(await count.textContent(), "1000 / 1000+ results");
  await input.press("Enter");
  assert.equal(await count.textContent(), "1 / 1000+ results");
  await input.fill("unmatched");
  assert.equal(await count.textContent(), "0 results");
  assert.ok(await panel.getByRole("button", { name: "Next result" }).isDisabled());
  await input.press("Escape");
  assert.ok(await focus(source));
  assert.deepEqual(await hit(), []);
  await page.keyboard.press("Alt+e");
  await page.getByRole("menuitem", { name: "Find", exact: true }).click();
  assert.equal(await input.inputValue(), "unmatched");
  await editor.press("Control+f");
  assert.equal(await chat.inputValue(), "session query");
  await source.press("Control+f");
  assert.equal(await input.inputValue(), "unmatched");
  await page.getByRole("button", { name: "Open file intro.md" }).click();
  assert.ok(await input.isHidden());
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  await page.keyboard.press("Control+f");
  assert.equal(await input.inputValue(), "");
  await input.fill("**this**");
  assert.equal(await count.textContent(), "0 results");
  await input.fill("check this passage");
  assert.deepEqual(await hit(), ["Check this passage"]);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-find.png"), scale: "css" });
  }
  await panel.getByRole("button", { name: "File viewer options" }).click();
  await panel.getByRole("menuitemcheckbox", { name: /Rich preview/ }).click();
  assert.ok(await input.isHidden());
  assert.deepEqual(await hit(), []);
  await page.keyboard.press("Control+f");
  await input.fill("**this**");
  assert.deepEqual(await hit(), ["**this**"]);
  await panel.getByRole("button", { name: "Close tab" }).click();
  assert.deepEqual(await hit(), []);
  assert.equal(await source.textContent(), text);
  assert.equal(await panel.getByRole("tab", { name: "report.txt", exact: true }).getAttribute("aria-selected"), "true");
  await panel.getByRole("button", { name: "Close tab" }).click();
  assert.ok(await panel.isHidden());
  await editor.press("Control+f");
  assert.equal(await chat.inputValue(), "session query");
  await chat.press("Escape");
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["Keep my question", 5, 7]);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
