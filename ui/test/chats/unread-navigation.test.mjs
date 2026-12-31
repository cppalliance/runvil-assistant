import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };

function controls(page) {
  const prompt = page.locator("#prompt");
  const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
  const query = palette.getByRole("combobox", { name: "Search commands" });
  const row = title => page.locator("nav .chat").filter({ hasText: title });
  // Dialog hiding precedes its queued close handler, which performs selection.
  const selected = async title => { await page.locator('nav .chat[aria-current="page"]').filter({ hasText: title }).waitFor(); };
  const open = async title => {
    await prompt.focus(); await page.keyboard.press("Control+Shift+p"); await palette.waitFor();
    await query.fill("Open next unread chat");
    await palette.getByRole("option").getByText("Open next unread chat: " + title, { exact: true }).waitFor();
  };
  const mark = async title => {
    await row(title).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
  };
  return { prompt, palette, query, row, selected, open, mark };
}

test("next unread opens folded chats, preserves drafts and reading position, and cancels stale named choices", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const { prompt, palette, query, row, selected, open, mark } = controls(page);
  for (const title of ["Oldest answer", "Middle answer", "Source answer"]) {
    if (title !== "Oldest answer") await page.locator("#create").click();
    await chooseModel(page); await prompt.fill(title); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" " + title + "\n\n" + "A long public paragraph.\n\n".repeat(55));
    await page.locator(".answer-actions").waitFor();
  }
  await prompt.fill("Keep the source draft");
  await page.locator("#transcript").evaluate(node => { node.scrollTop = 160; });
  const scroll = await page.locator("#transcript").evaluate(node => node.scrollTop);
  for (const title of ["Oldest answer", "Middle answer", "Source answer"]) await mark(title);
  await page.getByRole("button", { name: "Recents", exact: true }).click();
  await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(5, 12, "backward"));
  await open("Middle answer"); await page.keyboard.press("Escape"); await palette.waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node]),
    ["Keep the source draft", 5, 12, true]);
  assert.equal(await page.locator("nav .chat.unread").count(), 3);
  const requests = fixture.exchanges.length;
  await open("Middle answer");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await mkdir(process.env.ASSISTANT_SCREENSHOT, { recursive: true });
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "next-unread.png"), scale: "css" });
  }
  await page.keyboard.down("Enter"); await palette.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await selected("Middle answer");
  assert.equal(await row("Middle answer").getAttribute("aria-current"), "page");
  assert.equal(await row("Middle answer").evaluate(node => node.classList.contains("unread")), false);
  assert.equal(await page.locator("nav .chat.unread").count(), 2);
  assert.equal(fixture.exchanges.length, requests);
  await row("Source answer").click();
  assert.equal(await prompt.inputValue(), "Keep the source draft");
  assert.ok(Math.abs(await page.locator("#transcript").evaluate(node => node.scrollTop) - scroll) < 2);

  // A completion while the picker is open changes which chat is next. The old
  // named row must not open the newly eligible chat on the user's behalf.
  await row("Middle answer").click(); await prompt.fill("Another middle turn"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await row("Source answer").click(); await prompt.evaluate(node => node.setSelectionRange(2, 8));
  await open("Oldest answer"); fixture.finish(" completed in background");
  await page.waitForFunction(() => [...document.querySelectorAll("nav .chat.unread")].some(node => node.textContent === "Middle answer"));
  await query.press("Enter");
  assert.equal(await palette.isVisible(), true);
  await palette.getByText("Open next unread chat: Middle answer", { exact: true }).waitFor();
  assert.equal(await row("Source answer").getAttribute("aria-current"), "page");
  assert.equal(await page.locator("nav .chat.unread").count(), 2);
  await page.keyboard.press("Escape"); await palette.waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep the source draft", 2, 8]);
  await open("Middle answer"); await query.press("Enter"); await palette.waitFor({ state: "hidden" });
  await selected("Middle answer");
  await open("Oldest answer"); await query.press("Enter"); await palette.waitFor({ state: "hidden" });
  await selected("Oldest answer");
  await page.keyboard.press("Control+Shift+p"); await query.fill("Open next unread chat");
  await palette.getByText("No matching commands", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(fixture.exchanges.length, requests + 1);
  await desktop.close(true);
});

test("opening an unread chat with a queued approval focuses the request without sending or deciding", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload(); await chooseModel(page);
  const { prompt, palette, query, row, selected, open } = controls(page);
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Review contents") });
  await prompt.fill("Unread review"); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await prompt.fill("Read the attachment"); await prompt.press("Control+Enter");
  await page.getByRole("region", { name: "Queued messages" }).getByText("Read the attachment", { exact: true }).waitFor();
  await page.locator("#create").click(); await prompt.fill("Keep another draft");
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  fixture.finish(" first reply");
  await page.locator("nav .chat.waiting.unread").waitFor();
  const requests = fixture.exchanges.length;
  await open("Unread review"); await query.press("Enter"); await palette.waitFor({ state: "hidden" });
  await selected("Unread review");
  await page.locator(".approval").getByRole("button", { name: "Deny", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".approval")), true);
  assert.equal(await row("Unread review").evaluate(node => node.classList.contains("unread")), false);
  assert.equal(fixture.exchanges.length, requests);
  assert.deepEqual(commands.filter(command => ["decide", "stop", "steer"].includes(command.kind)), []);
  await row("Keep another draft").click();
  assert.equal(await prompt.inputValue(), "Keep another draft");
  await desktop.close(true);
});
