import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chooseModel, session } from "../desktop.mjs";

test("queue follow-ups once, keep drafts separate and pause after interruptions", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const queue = page.getByRole("button", { name: "Queue", exact: true });
  const list = page.getByRole("region", { name: "Queued messages" });
  const resume = list.getByRole("button", { name: "Resume" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const add = async text => {
    await editor.fill(text);
    await editor.press("Control+Enter");
  };
  const attach = async (name, text) => {
    await page.locator("#source").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
    await page.locator("#selected").getByText(name, { exact: true }).waitFor();
  };
  await chooseModel(page);
  await editor.fill("First question");
  assert.ok(await queue.isHidden());
  await editor.press("Enter");
  await live();
  await editor.fill("Do not send");
  await queue.click();
  assert.ok(await stop.isVisible());
  await attach("notes.txt", "Share these notes");
  await add("Explain the file");
  await add("Summarize");
  assert.equal(await editor.inputValue(), "");
  assert.equal(await list.getByRole("listitem").count(), 3);
  assert.equal(fixture.exchanges.length, 1);
  await list.getByRole("button", { name: "Delete queued message 1" }).click();
  assert.deepEqual(await list.locator("li span").allTextContents(), ["notes.txt · Explain the file", "Summarize"]);
  await attach("local.txt", "Still in draft");
  await editor.fill("In progress");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../queue.png"), scale: "css" });
  }
  await editor.press("Control+n");
  await editor.fill("Another chat");
  await editor.evaluate(node => node.setSelectionRange(1, 5));
  assert.ok(await list.isHidden());
  fixture.finish(" first");
  for (let i = 0; i < 200 && fixture.exchanges.length < 2; i++) await delay(25);
  assert.equal(fixture.exchanges.length, 2);
  const second = JSON.stringify(fixture.exchanges[1].messages);
  assert.match(second, /First question.*Hello first.*Explain the file.*Share these notes/);
  assert.doesNotMatch(second, /Summarize|Do not send|Still in draft|In progress|Another chat/);
  assert.deepEqual(await editor.evaluate(node => [node === document.activeElement, node.value,
    node.selectionStart, node.selectionEnd]), [true, "Another chat", 1, 5]);
  assert.equal(await page.locator("article").count(), 0);
  // The first answer is unread while the next queued message runs in the background.
  const sidebar = page.getByRole("navigation");
  const recents = sidebar.getByRole("button", { name: "Recents", exact: true });
  await recents.click();
  assert.ok(await sidebar.getByRole("status", { name: "Working" }).isVisible());
  await recents.click();
  await page.getByRole("button", { name: "First question", exact: true }).click();
  await live();
  await list.getByText("Summarize").waitFor();
  await editor.evaluate(node => node.setSelectionRange(4, 7));
  fixture.finish(" second");
  await page.locator(".question").getByText("Summarize").waitFor();
  await live();
  assert.equal(await list.getByRole("listitem").count(), 0);
  // A preview does not confirm admission. The submitted row's receipt remains
  // visible and unavailable for reuse until a durable event confirms it.
  assert.ok(await list.locator(".idle-draft").isVisible());
  assert.ok(await list.getByRole("button", { name: "Use as new message", exact: true }).isDisabled());
  assert.equal(fixture.exchanges.length, 3);
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["In progress", 4, 7]);
  assert.ok(await page.locator("#selected").getByText("local.txt").isVisible());
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[2].messages), /Still in draft/);

  await page.locator("#selected").getByRole("button", { name: "Remove attachment" }).click();
  await add("After stop");
  await editor.fill("Still editing");
  await stop.click();
  await list.getByText("Queue paused because you interrupted").waitFor();
  assert.equal(fixture.exchanges.length, 3);
  assert.equal(await editor.inputValue(), "Still editing");
  await resume.click();
  await live();
  assert.equal(await editor.inputValue(), "Still editing");
  assert.equal(fixture.exchanges.length, 4);
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages.at(-1)), /After stop/);
  await page.setViewportSize({ width: 390, height: 758 });
  await add("Keep paused");
  fixture.finish(" partial", 50, "length");
  await list.getByText("Queue paused", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 4);
  assert.ok(await list.evaluate(node => node.scrollWidth <= node.clientWidth));
  await list.getByRole("button", { name: "Delete queued message 1" }).click();
  assert.ok(await list.isHidden());
  assert.ok(await editor.evaluate(node => node === document.activeElement));
  await editor.fill("Error in the second reply");
  await editor.press("Enter");
  await live();
  for (let i = 1; i <= 8; i++) await add("Follow-up " + i);
  await add("Too many");
  assert.equal(await editor.inputValue(), "Too many");
  assert.equal(await list.getByRole("listitem").count(), 8);
  assert.match(await editor.evaluate(node => node.validationMessage), /8 messages/);
  // A generic rate limit is retried inside Runvil. An exhausted quota
  // ends the request, so Assistant must leave the other seven paused.
  fixture.fail(429, "private insufficient_quota");
  fixture.finish(" initial reply");
  await list.getByText("Queue paused", { exact: true }).waitFor();
  await page.getByText(/usage limit.*quota/).waitFor();
  assert.equal(fixture.exchanges.length, 6);
  assert.equal(await list.getByRole("listitem").count(), 7);
  assert.equal(await editor.inputValue(), "Too many");
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages.at(-1)), /Follow-up 1/);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /Follow-up 2|Too many/);
  await desktop.close(true);
});
