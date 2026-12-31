import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("copy the last complete code block without moving the caret or changing chats", {
  skip: process.platform !== "win32", timeout: 40000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.evaluate(() => {
    window.copies = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(text) {
        if (window.blocked) throw new Error("Permission denied");
        window.copies.push(text);
      } },
    });
  });
  const editor = page.getByRole("textbox", { name: "Message" });
  const copy = () => page.keyboard.press("Control+Shift+Semicolon");
  const copies = () => page.evaluate(() => window.copies);
  const notice = page.getByText("Copied code block to clipboard", { exact: true });
  const answer = page.locator(".answer").last();
  await editor.fill("Two samples");
  await chooseModel(page);
  await editor.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const source = 'if a < b {\n    print("café");\n}';
  fixture.finish("\n\n~~~txt\nfirst\n~~~\n\n~~~rust\n" + source + "\n~~~");
  await answer.locator(".snippet").last().waitFor();
  await editor.fill("Plain reply");
  await editor.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" with `inline` only");
  await answer.getByText("inline", { exact: true }).waitFor();
  await editor.fill("Keep the selection");
  await editor.evaluate(node => node.setSelectionRange(5, 8));
  await copy();
  await notice.waitFor();
  assert.deepEqual(await copies(), [source]);
  assert.deepEqual(await editor.evaluate(node => [
    node === document.activeElement, node.value, node.selectionStart, node.selectionEnd,
  ]), [true, "Keep the selection", 5, 8]);

  await page.keyboard.press("Control+n");
  assert.ok(await notice.isHidden());
  await copy();
  assert.deepEqual(await copies(), [source]);
  await page.getByRole("button", { name: "Two samples", exact: true }).click();
  await page.evaluate(() => { window.blocked = true; });
  await copy();
  await page.getByText("Copy failed", { exact: true }).waitFor();
  assert.deepEqual(await copies(), [source]);
  await page.evaluate(() => { window.blocked = false; });
  await copy();
  await notice.waitFor();
  assert.deepEqual(await copies(), [source, source]);
  const first = page.locator(".snippet").first();
  await first.getByRole("button", { name: "Copy code" }).press("Enter");
  await first.getByRole("button", { name: "Copied" }).waitFor();
  assert.deepEqual(await copies(), [source, source, "first"]);
  await desktop.close(true);
});
