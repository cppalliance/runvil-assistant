import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("Undo restores the exact removed image or file without changing text Undo or other selected content", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const editor = page.locator("#prompt");
  const selected = page.locator("#selected");
  const undo = page.getByRole("button", { name: "Undo attachment removal", exact: true });
  const notice = page.locator(".attachment-undo");
  const attach = page.locator("#source");
  const png = await page.screenshot({ scale: "css", clip: { x: 0, y: 0, width: 120, height: 90 } });
  const data = "data:image/png;base64," + png.toString("base64");
  const text = name => ({ name, mimeType: "text/plain", buffer: Buffer.from("Snapshot of " + name) });
  await editor.fill("Keep the current text");
  await editor.press("Control+End");
  await page.keyboard.type("X");
  await attach.setInputFiles([{ name: "screen.png", mimeType: "image/png", buffer: png }, text("a.txt"), text("b.txt")]);
  await selected.getByText("b.txt", { exact: true }).waitFor();
  await editor.evaluate(node => node.setSelectionRange(2, 8, "backward"));
  await selected.getByRole("button", { name: "Remove screen.png", exact: true }).click();
  await notice.getByText("Removed screen.png", { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "Keep the current textX");
  await undo.click();
  assert.equal(await selected.locator("img").getAttribute("src"), data);
  assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]), [2, 8, "backward"]);
  await editor.press("Control+z");
  assert.equal(await editor.inputValue(), "Keep the current text");
  assert.ok(await undo.isHidden());
  const remove = name => selected.locator(".file").filter({ hasText: name }).getByRole("button", { name: "Remove attachment", exact: true }).click();
  await remove("a.txt"); await remove("b.txt");
  await page.setViewportSize({ width: 390, height: 700 });
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../attachment-undo.png"), scale: "css" });
  }
  await undo.click();
  assert.ok(await selected.getByText("b.txt", { exact: true }).isVisible());
  assert.ok(await selected.getByText("a.txt", { exact: true }).isHidden());
  await remove("b.txt");
  await attach.setInputFiles(text("replacement.txt"));
  await selected.getByText("replacement.txt", { exact: true }).waitFor();
  assert.ok(await undo.isHidden(), "A replacement selection invalidates old Undo");
  await remove("replacement.txt");
  await page.getByRole("button", { name: "Dismiss attachment undo", exact: true }).click();
  assert.ok(await undo.isHidden());
  await editor.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const sent = fixture.exchanges[0].messages.findLast(message => message.role === "user")?.blocks;
  assert.ok(sent, "The submitted user message retains its image blocks");
  assert.deepEqual(sent.filter(block => block.type === "image").map(block => block.url), [data]);
  assert.ok(!JSON.stringify(sent).includes("Snapshot of"));
  fixture.finish(" reviewed");
  await page.getByText("Hello reviewed", { exact: true }).waitFor();
  await desktop.close(true);
});

test("last-file Undo expires on send, queue, queued edit, chat switch, paste restoration and reload", {
  skip: process.platform !== "win32", timeout: 50000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const editor = page.locator("#prompt");
  const selected = page.locator("#selected");
  const undo = page.getByRole("button", { name: "Undo attachment removal", exact: true });
  const removeLast = async () => {
    await page.locator("#source").setInputFiles({ name: "last.txt", mimeType: "text/plain", buffer: Buffer.from("Ephemeral bytes") });
    await selected.getByText("last.txt", { exact: true }).waitFor();
    await selected.getByRole("button", { name: "Remove attachment", exact: true }).click();
    await undo.waitFor();
  };
  await editor.fill("First turn"); await removeLast();
  await editor.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.ok(await undo.isHidden());
  await editor.fill("Queued turn"); await removeLast();
  await editor.press("Control+Enter");
  assert.ok(await undo.isHidden());
  const queue = page.getByRole("region", { name: "Queued messages" });
  await queue.getByRole("button", { name: "Queued message actions" }).click();
  await queue.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  await removeLast(); await editor.press("Control+Enter");
  assert.ok(await undo.isHidden());
  await editor.fill("Kept draft");
  await queue.getByRole("button", { name: "Queued message actions" }).click();
  await queue.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  await removeLast(); await editor.press("Control+z");
  assert.equal(await editor.inputValue(), "Kept draft");
  assert.ok(await undo.isHidden(), "Restoring the previous draft expires removed queued contents");
  assert.ok(await selected.isHidden());
  await editor.fill("Unsent draft"); await removeLast();
  await editor.press("Control+n");
  assert.ok(await undo.isHidden());
  await page.getByRole("button", { name: "First turn", exact: true }).click();
  assert.equal(await editor.inputValue(), "Unsent draft");
  assert.ok(await undo.isHidden());
  assert.ok(await selected.isHidden());
  const paste = "Pasted passage ".repeat(400);
  await editor.evaluate((node, text) => {
    const clipboardData = new DataTransfer(); clipboardData.setData("text/plain", text);
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, paste);
  await selected.getByRole("button", { name: "Show in text field", exact: true }).click();
  assert.ok(await undo.isHidden(), "Text restoration must not offer duplicated attachment content");
  assert.ok((await editor.inputValue()).includes(paste));
  await editor.fill("Reload draft"); await removeLast();
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Reload draft");
  assert.ok(await undo.isHidden());
  assert.ok(await selected.isHidden());
  assert.equal(fixture.exchanges.length, 1);
  assert.ok(!JSON.stringify(fixture.exchanges[0].messages).includes("Ephemeral bytes"));
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
  await desktop.close(true);
});
