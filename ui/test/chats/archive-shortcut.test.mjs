import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 60000 };
test("archive shortcut uses the current chat owner, blocks drafts and never repeats a held command", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const writes = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { const command = JSON.parse(frame); if (command.kind === "setArchive") writes.push(command); server.send(frame); });
  });
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt");
  await prompt.fill("Archive shortcut target"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" completed"); await page.locator(".answer-actions").last().waitFor();
  await prompt.fill("Keep this draft"); await prompt.press("Control+Shift+a");
  assert.equal(writes.length, 0); assert.equal(await prompt.inputValue(), "Keep this draft");
  await prompt.fill("");
  await prompt.evaluate(node => node.dispatchEvent(new KeyboardEvent("keydown", {
    key: "A", code: "KeyA", ctrlKey: true, shiftKey: true, repeat: true, bubbles: true, cancelable: true,
  })));
  assert.equal(writes.length, 0);
  await prompt.press("Control+Shift+a");
  const toast = page.locator(".toast").filter({ hasText: "Archive shortcut target" });
  await toast.getByText("Archived “Archive shortcut target”.", { exact: true }).waitFor();
  assert.equal(writes.length, 1); assert.equal(writes[0].archived, true);
  await toast.getByRole("button", { name: "View", exact: true }).click();
  await page.locator(".prompt-text").getByText("Archive shortcut target", { exact: true }).waitFor();
  await page.keyboard.press("Meta+Shift+a");
  await page.locator("nav .chat").filter({ hasText: /^Archive shortcut target$/ }).waitFor();
  assert.deepEqual(writes.map(command => [command.thread, command.archived]), [[writes[0].thread, true], [writes[0].thread, false]]);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
