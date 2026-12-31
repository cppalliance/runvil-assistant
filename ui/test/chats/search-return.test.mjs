import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };

async function selectedChat(page, title) {
  // Dialog hiding precedes its queued close handler, which performs selection.
  await page.locator('nav .chat[aria-current="page"]').filter({ hasText: title }).waitFor();
}

async function search(page, query) {
  await page.locator("#prompt").press("Control+k");
  await page.locator("#switcher").waitFor();
  await page.locator("#query").fill(query);
  await page.locator("#results [role=option]").first().waitFor();
  await page.locator("#query").press("Enter");
  await page.locator("#switcher").waitFor({ state: "hidden" });
  await selectedChat(page, query);
}

test("Return from consecutive search results preserves the original draft, attachment, caret and reading position", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), page = desktop.page, prompt = page.locator("#prompt");
  for (const title of ["Origin Alpha", "Result Beta", "Result Gamma"]) {
    if (title !== "Origin Alpha") await page.locator("#create").click();
    await chooseModel(page); await prompt.fill(title); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" " + title + "\n\n" + "Long public paragraph.\n\n".repeat(55));
    await page.locator(".answer-actions").waitFor();
  }
  await page.locator("nav .chat").filter({ hasText: "Origin Alpha" }).click();
  await prompt.fill("Keep my unfinished draft");
  await page.locator("#source").setInputFiles({ name: "kept-note.txt", mimeType: "text/plain", buffer: Buffer.from("Unsent context") });
  const attachment = page.getByRole("button", { name: "Open file kept-note.txt", exact: true });
  await attachment.waitFor();
  await prompt.focus();
  await prompt.evaluate(node => node.setSelectionRange(5, 13, "backward"));
  await page.locator("#transcript").evaluate(node => { node.scrollTop = 140; });
  const originalScroll = await page.locator("#transcript").evaluate(node => node.scrollTop);
  await search(page, "Result Beta");
  await prompt.fill("Beta stays too");
  await search(page, "Result Gamma");
  const exchanges = fixture.exchanges.length;
  await prompt.press("Control+k");
  const back = page.getByRole("button", { name: "Return to Origin Alpha", exact: true });
  await back.waitFor();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await mkdir(process.env.ASSISTANT_SCREENSHOT, { recursive: true });
    const original = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    await page.setViewportSize({ width: 390, height: 720 });
    await back.waitFor();
    assert.equal(await page.locator("#switcher").evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "search-return-narrow.png"), scale: "css" });
    await page.setViewportSize(original);
  }
  await page.locator("#query").fill("No matching result");
  await page.locator("#no-results").waitFor();
  await page.keyboard.press("Escape");
  await prompt.press("Control+k");
  await back.focus(); await back.press("Enter");
  await page.locator("#switcher").waitFor({ state: "hidden" });
  await selectedChat(page, "Origin Alpha");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection,
    document.activeElement === node]), ["Keep my unfinished draft", 5, 13, "backward", true]);
  assert.ok(await attachment.isVisible());
  assert.ok(Math.abs(await page.locator("#transcript").evaluate(node => node.scrollTop) - originalScroll) < 2);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "search-return-restored.png"), scale: "css" });
  }
  await prompt.evaluate(node => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", repeat: true, bubbles: true })));
  assert.equal(await prompt.inputValue(), "Keep my unfinished draft");
  assert.equal(fixture.exchanges.length, exchanges);
  await search(page, "Result Beta");
  assert.equal(await prompt.inputValue(), "Beta stays too");
  await prompt.press("Control+Shift+p");
  const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
  await palette.getByRole("combobox").fill("Return to search origin");
  await palette.getByRole("option").getByText("Return to search origin: Origin Alpha", { exact: true }).waitFor();
  await palette.getByRole("combobox").press("Enter");
  await palette.waitFor({ state: "hidden" });
  await selectedChat(page, "Origin Alpha");
  assert.equal(await prompt.inputValue(), "Keep my unfinished draft");
  assert.ok(await attachment.isVisible());
  assert.equal(fixture.exchanges.length, exchanges);
  await desktop.close(true);
});

test("Return selects the original pending approval without stealing its focus or making a decision", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), page = desktop.page, prompt = page.locator("#prompt");
  await chooseModel(page); await prompt.fill("Other completed chat"); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor(); fixture.finish(" done");
  await page.locator(".answer-actions").waitFor();
  await page.locator("#create").click(); await chooseModel(page);
  fixture.announce("Review before reading.", { path: "/private.txt" });
  await prompt.fill("Origin waiting review"); await page.locator("#send").click();
  const deny = page.getByRole("button", { name: "Deny", exact: true });
  await deny.waitFor(); await prompt.fill("Keep approval follow-up");
  await search(page, "Other completed chat");
  const exchanges = fixture.exchanges.length;
  await prompt.press("Control+k");
  await page.getByRole("button", { name: "Return to Origin waiting review", exact: true }).click();
  await page.locator("#switcher").waitFor({ state: "hidden" });
  await selectedChat(page, "Origin waiting review");
  await deny.waitFor();
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".approval")), true);
  assert.equal(await prompt.inputValue(), "Keep approval follow-up");
  assert.equal(fixture.exchanges.length, exchanges);
  assert.ok(await deny.isEnabled());
  await deny.click(); await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" denied"); await page.locator(".answer-actions").waitFor();
  await desktop.close(true);
});
