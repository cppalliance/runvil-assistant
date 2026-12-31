import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("recall this chat’s last twenty prompts or edit the last waiting message with Up", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const editor = page.getByRole("textbox", { name: "Message" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const waiting = page.getByRole("region", { name: "Queued messages" });
  const chips = page.locator("#selected");
  const start = async text => {
    await editor.fill(text);
    await editor.press("Enter");
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  };
  const finish = async () => {
    fixture.finish(" there");
    await stop.waitFor({ state: "hidden" });
  };
  const press = async (key, expected) => {
    await editor.press(key);
    assert.equal(await editor.inputValue(), expected, key);
  };
  const attach = async name => {
    await page.locator("#source").setInputFiles({
      name, mimeType: "text/plain", buffer: Buffer.from(name + " contents"),
    });
    await chips.getByText(name, { exact: true }).waitFor();
  };
  await press("ArrowUp", "");
  await attach("old.txt");
  await start("Plan");
  await finish();
  const message = "First line\nSecond line 🐈";
  await start(message);
  await finish();
  await press("ArrowDown", "");
  await press("Shift+ArrowUp", "");
  await press("Control+ArrowUp", "");
  await press("ArrowUp", message);
  assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd]),
    [message.length, message.length]);
  await press("ArrowUp", "Plan");
  assert.equal(await chips.getByText("old.txt").count(), 0);
  await press("ArrowUp", message);
  await press("ArrowDown", "");
  await press("ArrowUp", message);
  await editor.press("Home");
  await press("ArrowUp", message);
  await editor.press("Control+End");
  await press("ArrowUp", "Plan");
  await press("ArrowDown", message);
  await editor.press("a");
  await press("ArrowUp", message + "a");
  assert.equal(fixture.exchanges.length, 2);

  await editor.press("Control+n");
  await press("ArrowUp", "");
  await chooseModel(page);
  await start("Second chat");
  await finish();
  await press("ArrowUp", "Second chat");
  await press("ArrowDown", "");
  await page.getByRole("button", { name: "Plan", exact: true }).click();
  assert.equal(await editor.inputValue(), message + "a");
  await editor.fill("");
  await press("ArrowUp", message);
  await press("ArrowDown", "");

  await start("Working");
  await editor.fill("Wait here");
  await editor.press("Control+Enter");
  await attach("queued.txt");
  await editor.fill("Last waiting");
  await editor.press("Control+Enter");
  await attach("draft.txt");
  await press("ArrowUp", "Last waiting");
  assert.ok(await chips.getByText("queued.txt").isVisible());
  assert.ok(await chips.getByText("draft.txt").isHidden());
  assert.deepEqual(await waiting.locator("li span").allTextContents(), ["Wait here"]);
  await editor.press("Control+z");
  assert.ok(await chips.getByText("draft.txt").isVisible());
  assert.equal(await waiting.getByRole("listitem").count(), 2);
  assert.equal(fixture.exchanges.length, 4);
  await waiting.getByRole("button", { name: "Delete queued message 1" }).click();
  await waiting.getByRole("button", { name: "Delete queued message 1" }).click();
  await finish();
  await press("ArrowUp", "Working");
  assert.ok(await chips.getByText("draft.txt").isVisible());
  await chips.getByRole("button", { name: "Remove attachment" }).click();
  await press("ArrowDown", "");

  for (let i = 1; i <= 21; i++) {
    await start("Message " + i);
    await finish();
  }
  for (let i = 21; i >= 2; i--) await press("ArrowUp", "Message " + i);
  await press("ArrowUp", "Message 21");
  await press("ArrowDown", "");
  assert.equal(fixture.exchanges.length, 25);
  await desktop.close(true);
});
