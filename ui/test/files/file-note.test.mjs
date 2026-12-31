import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("add just a file passage with an optional note, preserving attachment approval and the draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const editor = page.getByRole("textbox", { name: "Message" });
  const panel = page.locator("#file-viewer");
  const add = page.locator("#add-quote");
  const chip = page.locator("#quotes");
  const input = page.getByRole("textbox", { name: "Note", exact: true });
  const source = panel.locator("#file-source");
  const opener = page.getByRole("button", { name: "Open file notes.txt" });
  const excerpt = "  Selected part\n    second line";
  const documentText = "excluded prefix\n" + excerpt + "\n" + "private line\n".repeat(6000);
  const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.locator("#source").setInputFiles([
    file("notes.txt", documentText), file("readme.md", "# Overview\n\nUse **this passage**."),
  ]);
  await page.locator("#selected").getByText("On request").waitFor();
  await editor.fill("Keep these words");
  await editor.evaluate(node => node.setSelectionRange(5, 10));
  await opener.click();
  async function selectExcerpt() {
    await source.evaluate((pre, excerpt) => {
      const index = pre.textContent.indexOf(excerpt);
      window.getSelection().setBaseAndExtent(pre.firstChild, index, pre.firstChild, index + excerpt.length);
    }, excerpt);
    await add.waitFor();
  }
  await selectExcerpt();
  await page.keyboard.press("Escape");
  assert.ok(await add.isHidden());
  assert.ok(await panel.isVisible());
  await selectExcerpt();
  await add.click();
  assert.ok(await input.evaluate(node => document.activeElement === node));
  assert.equal(await input.getAttribute("placeholder"), "Add an optional comment…");
  await input.fill("Do not include this");
  await source.click({ position: { x: 8, y: 8 } });
  await page.waitForFunction(() => document.activeElement === document.querySelector("#file-note textarea"));
  assert.equal(await input.inputValue(), "Do not include this");
  assert.ok(await chip.isHidden());
  const highlight = () => page.evaluate(() => Array.from(
    CSS.highlights.get("file-quote") ?? [], range => range.toString()));
  assert.deepEqual(await highlight(), [excerpt]);
  await input.press("Escape");
  await input.waitFor({ state: "hidden" });
  assert.deepEqual(await highlight(), []);
  assert.ok(await panel.isVisible());
  assert.ok(await chip.isHidden());
  assert.ok(await source.evaluate(node => node === document.activeElement));
  await selectExcerpt();
  await add.click();
  await source.click({ position: { x: 8, y: 8 } });
  await input.waitFor({ state: "hidden" });
  await selectExcerpt();
  await add.click();
  await input.fill("Another unsent note");
  await page.getByRole("button", { name: "Open file readme.md" }).click();
  await input.waitFor({ state: "hidden" });
  await panel.locator(".file-preview strong").waitFor();
  assert.deepEqual(await highlight(), []);
  assert.ok(await chip.isHidden());
  await opener.click();
  await selectExcerpt();
  await add.click();
  assert.equal(await input.inputValue(), "");
  await input.fill("é".repeat(33000));
  await input.press("Enter");
  assert.ok(await input.evaluate(node => node.validity.customError));
  assert.ok(await chip.isHidden());
  await input.fill("Explain this");
  await input.press("Tab");
  const submit = panel.getByRole("button", { name: "Add to chat", exact: true });
  assert.ok(await submit.evaluate(node => node === document.activeElement));
  await submit.press("Shift+Tab");
  // The WebView has one document. Simulate switching away and returning
  // before the first animation frame, without taking focus from the host.
  await input.evaluate(async node => {
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false });
    try { node.blur(); } finally { delete document.hasFocus; }
    await new Promise(requestAnimationFrame);
  });
  assert.ok(await input.isVisible());
  assert.equal(await input.inputValue(), "Explain this");
  assert.deepEqual(await highlight(), [excerpt]);
  assert.ok(await chip.isHidden());
  await input.focus();
  await input.press("Shift+Tab");
  await page.waitForFunction(() => document.activeElement === document.querySelector("#file-note textarea"));
  await input.press("Shift+Enter");
  await page.keyboard.type("briefly");
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => {
    const box = document.querySelector("#file-note").getBoundingClientRect();
    return box.width > 0 && box.x >= 0 && box.right <= 391;
  });
  assert.equal(await input.inputValue(), "Explain this\nbriefly");
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => {
    const box = document.querySelector("#file-note").getBoundingClientRect();
    const preview = document.querySelector("#file-preview-pane").getBoundingClientRect();
    return box.width > 0 && preview.left > 0 && box.left >= preview.left
      && box.right <= preview.right && box.right <= innerWidth;
  });
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-note.png"), scale: "css" });
  }
  await input.press("Enter");
  await chip.getByText("1 selection").waitFor();
  assert.deepEqual(await highlight(), []);
  assert.ok(await input.isHidden());
  assert.ok(await panel.isVisible());
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["Keep these words", 5, 10]);
  assert.equal(fixture.exchanges.length, 0);
  await chip.getByText("1 selection").click();
  const quote = "notes.txt · Lines 2–3\n" + excerpt + "\n\nExplain this\nbriefly";
  assert.equal(await chip.locator(".quote-preview span").textContent(), "“" + quote + "”");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open file readme.md" }).click();
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  await panel.locator(".file-preview strong").selectText();
  await add.click();
  await input.waitFor();
  const box = await page.locator("#file-note").boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 391);
  await panel.getByRole("button", { name: "Add to chat" }).click();
  await panel.waitFor({ state: "hidden" });
  assert.ok(await editor.evaluate(node => document.activeElement === node));
  await chip.getByText("2 selections").click();
  assert.equal(await chip.locator(".quote-preview span").last().textContent(), "“readme.md\nthis passage”");
  await page.keyboard.press("Escape");
  await page.locator("#selected .file").filter({ hasText: "readme.md" }).getByRole("button", { name: "Remove attachment" }).click();
  assert.ok(await page.locator("#selected").getByText("On request").isVisible());
  await panel.waitFor();
  await page.keyboard.press("Control+Alt+b");
  await panel.waitFor({ state: "hidden" });
  assert.equal(await page.locator("main").evaluate(node => node.inert), false);
  await editor.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  const sent = JSON.stringify(fixture.exchanges[0].messages.at(-1));
  assert.match(sent, /notes.txt · Lines 2–3.*Selected part.*second line.*Explain this.*briefly.*readme.md.*this passage/);
  assert.doesNotMatch(sent, /excluded prefix|private line|Do not include this|Another unsent note|Overview/);
  fixture.finish(" there");
  await page.getByText("Hello there", { exact: true }).waitFor();
  await desktop.close(true);
});
