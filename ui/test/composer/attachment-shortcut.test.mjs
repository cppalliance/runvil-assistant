import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 45000 };
test("attachment shortcut respects draft selection, native editing, discrete keys and enabled controls", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep this selected draft");
  const focusAfterFill = await prompt.evaluate(node => ({ focused: document.activeElement === node, documentFocused: document.hasFocus() }));
  // Activate the hidden WebView before dispatching keyboard input.
  await prompt.click();
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  // Intercept the existing input activation so no OS file picker can block a hidden run.
  await page.evaluate(() => {
    window.attachmentShortcutCalls = 0;
    window.attachmentShortcutEvent = null;
    document.addEventListener("keydown", event => {
      window.attachmentShortcutEvent = {
        target: event.target.id, key: event.key, code: event.code,
        ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey,
        repeat: event.repeat, composing: event.isComposing, prevented: event.defaultPrevented,
      };
    });
    document.querySelector("#source").click = () => { window.attachmentShortcutCalls++; };
  });
  const calls = () => page.evaluate(() => window.attachmentShortcutCalls);
  await prompt.press("Control+u");
  assert.equal(await calls(), 1, JSON.stringify({ focusAfterFill, state: await page.evaluate(() => ({
    event: window.attachmentShortcutEvent,
    active: document.activeElement?.id,
    documentFocused: document.hasFocus(),
    attachDisabled: document.querySelector("#attach").disabled,
    overlays: [...document.querySelectorAll("dialog[open], :popover-open")].map(node => node.id),
  })) }));
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    ["Keep this selected draft", 5, 9, "backward"]);
  for (const detail of [{ repeat: true }, { isComposing: true }, { altKey: true, shiftKey: true }]) {
    await prompt.evaluate((node, detail) => node.dispatchEvent(new KeyboardEvent("keydown", {
      key: "u", code: "KeyU", ctrlKey: true, bubbles: true, cancelable: true, ...detail,
    })), detail);
  }
  assert.equal(await calls(), 1);
  await prompt.press("Control+f");
  const query = page.locator("#find input"); await query.fill("Keep");
  await query.press("Control+u"); assert.equal(await calls(), 1);
  assert.equal(await query.inputValue(), "Keep"); await query.press("Escape");
  await page.locator("#attach").focus(); await page.keyboard.press("Control+u"); assert.equal(await calls(), 2);
  await page.locator("#attach").evaluate(node => { node.disabled = true; });
  await prompt.focus(); await prompt.press("Control+u"); assert.equal(await calls(), 2);
  await page.locator("#attach").evaluate(node => { node.disabled = false; });
  await prompt.press("Control+Comma"); await page.locator("#settings").waitFor();
  await page.keyboard.press("Control+u"); assert.equal(await calls(), 2);
  assert.equal(fixture.exchanges.length, 0);
  await page.keyboard.press("Escape"); await page.locator("#settings").waitFor({ state: "hidden" });
  await desktop.close(true);
});
