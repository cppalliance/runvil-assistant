import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const effects = commands => commands.filter(command => [
  "ask", "askQueued", "decide", "stop", "steer", "setArchive", "setReadState",
].includes(command.kind));

test("search previews later unread and archived turns without leaving the draft, and recovers unavailable targets explicitly", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), dialog = page.locator("#switcher"), query = page.locator("#query");
  const results = page.locator("#results"), options = results.getByRole("option"), filter = page.locator("#search-project");
  const preview = dialog.getByRole("region", { name: "Matching turn preview", exact: true });
  const toggle = expanded => dialog.getByRole("button", { name: expanded ? "Hide preview" : "Show preview", exact: true });
  const target = page.locator("nav .chat").filter({ hasText: "Preview target" });
  for (const [index, text] of ["Preview target", "Middle turn", "Later matching turn"].entries()) {
    await prompt.fill(text); await prompt.press("Enter");
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    if (index < 2) {
      fixture.finish(index ? " unrelated reply" : " preview-needle first reply");
      await page.locator(".answer-actions").nth(index).waitFor();
    }
  }
  await page.locator("#transcript").evaluate(node => { window.previewRows = [...node.querySelectorAll("article")]; });
  await page.locator("#create").click(); await prompt.fill("Keep my draft while reading");
  await page.locator("#source").setInputFiles({ name: "kept-preview.txt", mimeType: "text/plain", buffer: Buffer.from("Unsent context") });
  const attachment = page.getByRole("button", { name: "Open file kept-preview.txt", exact: true });
  await attachment.waitFor();
  fixture.finish(" preview-needle later reply\n\n**Literal formatting** <button>not a control</button>\n" + "LongUnbrokenText".repeat(80));
  await page.locator("nav .chat.unread").waitFor();
  await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(5, 13, "backward"));
  const draft = await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  const baseline = effects(commands).length;
  const search = async () => {
    await page.keyboard.press("Control+k"); await dialog.waitFor(); await query.fill("preview-needle");
    await filter.selectOption("null");
  };
  await search(); assert.equal(await options.count(), 2); await query.press("ArrowDown");
  assert.equal(await dialog.locator(".chat-search-project[hidden]").isVisible(), false, "Unavailable Return has no blank footer");
  const highlighted = await query.getAttribute("aria-activedescendant");
  await results.evaluate(node => { node.scrollTop = node.scrollHeight; window.previewResultNodes = [...node.children]; });
  const resultScroll = await results.evaluate(node => node.scrollTop);
  await toggle(false).click(); await preview.waitFor();
  await preview.getByRole("heading", { name: "Preview target · Turn 3", exact: true }).waitFor();
  assert.match(await preview.textContent(), /preview-needle later reply/);
  assert.equal(await preview.locator("button, a, input, textarea, script").count(), 0);
  assert.match(await preview.textContent(), /\*\*Literal formatting\*\* <button>not a control<\/button>/);
  assert.equal(await target.getAttribute("aria-description"), "Unread");
  assert.equal(await page.locator('nav .chat[aria-current="page"]').textContent(), "Keep my draft while reading");
  assert.equal(await dialog.getByRole("button", { name: /^Return to / }).count(), 0);
  assert.equal(effects(commands).length, baseline);
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.setViewportSize({ width: 580, height: 720 });
  assert.equal(await preview.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.equal(await preview.evaluate(node => getComputedStyle(node).userSelect), "text");
  await page.setViewportSize({ width: 390, height: 720 });
  await toggle(true).scrollIntoViewIfNeeded();
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await preview.scrollIntoViewIfNeeded();
  assert.equal(await preview.evaluate(node => {
    const bounds = node.getBoundingClientRect(), parent = node.closest("dialog").getBoundingClientRect();
    return node.scrollWidth <= node.clientWidth && bounds.top >= parent.top && bounds.bottom <= parent.bottom;
  }), true, "The preview remains vertically reachable and wraps at the established narrow width");
  await preview.locator(".chat-search-preview-message").last().evaluate(node => {
    const selection = window.getSelection(), range = document.createRange();
    range.selectNodeContents(node); selection.removeAllRanges(); selection.addRange(range);
  });
  assert.match(await page.evaluate(() => window.getSelection().toString()), /preview-needle later reply/);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await mkdir(process.env.ASSISTANT_SCREENSHOT, { recursive: true });
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "chat-search-preview-390.png"), scale: "css" });
  }
  await page.setViewportSize(size); await toggle(true).click();
  assert.equal(await query.getAttribute("aria-activedescendant"), highlighted);
  assert.equal(await query.inputValue(), "preview-needle"); assert.equal(await filter.inputValue(), "null");
  assert.equal(await results.evaluate(node => node.scrollTop), resultScroll);
  assert.equal(await results.evaluate(node => [...node.children].every((row, index) => row === window.previewResultNodes[index])), true);
  await query.press("Escape"); await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), draft);
  assert.ok(await attachment.isVisible()); assert.equal(effects(commands).length, baseline);

  await target.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click(); await target.waitFor({ state: "hidden" });
  const archivedBaseline = effects(commands).length;
  await search(); await query.press("ArrowDown");
  await toggle(false).focus(); await page.keyboard.press("Enter");
  await preview.getByRole("heading", { name: "Preview target · Turn 3 · Archived", exact: true }).waitFor();
  assert.equal(effects(commands).length, archivedBaseline, "Preview neither restores nor acknowledges an archived chat");
  await options.first().hover(); await preview.getByRole("heading", { name: "Preview target · Turn 1 · Archived", exact: true }).waitFor();
  await toggle(true).click();
  await page.evaluate(() => window.previewRows[0].remove());
  await toggle(false).click();
  await dialog.getByText("This turn is no longer available.", { exact: true }).waitFor();
  assert.equal(await preview.isVisible(), false); assert.equal(await options.count(), 1);
  assert.equal(await query.inputValue(), "preview-needle"); assert.equal(await filter.inputValue(), "null");
  await query.press("ArrowDown"); assert.equal(await preview.isVisible(), false);
  await toggle(false).click();
  await preview.getByRole("heading", { name: "Preview target · Turn 2 · Archived", exact: true }).waitFor();
  await query.fill("Preview target");
  await preview.getByText("Select a matching turn to preview.", { exact: true }).waitFor();
  await query.fill("no matches anywhere");
  assert.equal(await preview.textContent(), "Select a matching turn to preview.");
  assert.equal(effects(commands).length, archivedBaseline);
  await query.fill("preview-needle"); await query.press("Enter"); await dialog.waitFor({ state: "hidden" });
  await page.locator('nav .chat[aria-current="page"]').filter({ hasText: "Preview target" }).waitFor();
  assert.equal(effects(commands).filter(command => command.kind === "setArchive" && !command.archived).length, 1);
  await page.keyboard.press("Control+k"); await dialog.waitFor();
  await dialog.getByRole("button", { name: "Return to Keep my draft while reading", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), draft);
  assert.ok(await attachment.isVisible()); assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});
