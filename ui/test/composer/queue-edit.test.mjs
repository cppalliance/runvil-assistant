import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("edit a queued message without losing a different draft or sending stale text", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const chips = page.locator("#selected");
  const list = page.getByRole("region", { name: "Queued messages" });
  const resume = list.getByRole("button", { name: "Resume" });
  const queue = page.getByRole("button", { name: "Save queued message", exact: true });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const actions = list.getByRole("button", { name: "Queued message actions" });
  const change = list.getByRole("menuitem", { name: "Edit message" });
  const order = () => list.locator("li span").allTextContents();
  const next = async text => {
    await page.locator(".question").last().getByText(text, { exact: true }).waitFor();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  };
  const edit = async index => {
    await actions.nth(index).click();
    await change.click();
    assert.ok(await editor.evaluate(node => node === document.activeElement));
  };
  const add = async text => {
    await editor.fill(text);
    await editor.press("Control+Enter");
  };
  const attach = async (name, contents) => {
    await page.locator("#source").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(contents) });
    await chips.getByText(name, { exact: true }).waitFor();
  };
  const restored = async () => {
    assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd,
      node.selectionDirection]), ["Draft here", 1, 6, "backward"]);
    assert.ok(await chips.getByText("private.txt").isVisible());
    assert.ok(await chips.getByText("info.txt").isHidden());
  };
  await editor.fill("Plan");
  await editor.press("Enter");
  await next("Plan");
  await add("First");
  await attach("info.txt", "Only for corrected request");
  await add("Typo");
  await add("After");
  await attach("private.txt", "Keep this out");
  await editor.fill("Draft here");
  await editor.evaluate(node => node.setSelectionRange(1, 6, "backward"));
  await edit(1);
  assert.equal(await editor.inputValue(), "Typo");
  assert.ok(await chips.getByText("info.txt").isVisible());
  assert.ok(await chips.getByText("private.txt").isHidden());
  assert.deepEqual(await order(), ["First", "After"]);
  await actions.first().click();
  assert.ok(await change.isDisabled());
  await page.keyboard.press("Escape");
  await editor.press("Control+z");
  await restored();
  assert.deepEqual(await order(), ["First", "info.txt · Typo", "After"]);
  await edit(1);
  await editor.press("End");
  await editor.press("x");
  await editor.press("Control+z");
  assert.equal(await editor.inputValue(), "Typo");
  await editor.fill("Corrected");
  await editor.press("Control+n");
  await editor.fill("Independent draft");
  await page.getByRole("button", { name: "Plan", exact: true }).click();
  assert.equal(await editor.inputValue(), "Corrected");
  fixture.finish(" step");
  await next("First");
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /Typo|Keep this out|Only for corrected request/);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../queue-edit.png"), scale: "css" });
  }
  await editor.press("Enter");
  await restored();
  assert.deepEqual(await order(), ["info.txt · Corrected", "After"]);
  fixture.finish(" ready");
  await next("Corrected");
  const body = JSON.stringify(fixture.exchanges.at(-1).messages.at(-1));
  assert.match(body, /Only for corrected request/);
  assert.doesNotMatch(body, /Typo|Draft here|Keep this out/);
  await edit(0);
  await editor.fill("Late change");
  fixture.finish(" over");
  await stop.waitFor({ state: "hidden" });
  assert.ok(await queue.isVisible());
  assert.ok(await list.isHidden());
  await queue.click();
  await resume.waitFor();
  await restored();
  assert.equal(fixture.exchanges.length, 3);
  assert.deepEqual(await order(), ["Late change"]);
  await edit(0);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Undo/ }).click();
  await restored();
  assert.deepEqual(await order(), ["Late change"]);
  await resume.click();
  await next("Late change");
  assert.equal(fixture.exchanges.length, 4);
  await chips.getByRole("button", { name: "Remove attachment" }).click();
  await add("Hold");
  await edit(0);
  await editor.fill("");
  await stop.click();
  await stop.waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "");
  assert.ok(await queue.isDisabled());
  await editor.fill("After interruption");
  await editor.press("Control+Enter");
  await list.getByText("Queue paused because you interrupted").waitFor();
  assert.deepEqual(await order(), ["After interruption"]);
  assert.equal(fixture.exchanges.length, 4);
  assert.equal(await editor.inputValue(), "");
  await desktop.close(true);
});
