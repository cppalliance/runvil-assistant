import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const panel = page => page.getByRole("dialog", { name: "Bookmarked turns", exact: true });
const entry = (page, turn) => panel(page).getByRole("button").filter({ has: page.getByText(`Turn ${turn}`, { exact: true }) });
const row = (page, turn) => page.locator("#transcript article").nth(turn - 1);
async function open(page) {
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Bookmarked turns…", exact: true }).click();
  await panel(page).waitFor();
}
async function mark(page, turn) {
  await row(page, turn).locator(".question").first().hover();
  await row(page, turn).getByRole("button", { name: "Bookmark turn", exact: true }).click();
}
async function finish(page, fixture) {
  fixture.finish(" done"); await page.waitForFunction(() => !document.querySelector("#send.stop"));
}
const position = node => [node.selectionStart, node.selectionEnd, node.selectionDirection, node.scrollTop, node.scrollLeft];

test("bookmarks navigate exact failed and duplicate turns while preserving rich drafts, Undo, queue, approval and Files", {
  skip: process.platform !== "win32", timeout: 120000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [], errors = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  page.on("pageerror", error => errors.push(error.message));
  await page.reload(); await chooseModel(page);
  const editor = page.locator("#prompt"), transcript = page.locator("#transcript");
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 80 }, scale: "css" });
  for (let turn = 1; turn <= 7; turn++) {
    await editor.fill(turn === 7 ? "" : turn === 3 || turn === 6 ? "Duplicate useful prompt" : `Prompt ${turn}`);
    if (turn === 7) {
      await page.locator("#source").setInputFiles({ name: "image-only.png", mimeType: "image/png", buffer: png });
      await page.locator("#selected").getByRole("button", { name: "image-only.png", exact: true }).waitFor();
    }
    if (turn === 6) fixture.fail(403, "Fixture denied access");
    await editor.press("Enter");
    if (turn === 6) { await page.getByText(/provider denied access.*credentials/).waitFor(); continue; }
    await row(page, turn).locator(".answer").getByText("Hello", { exact: true }).waitFor();
    await finish(page, fixture);
  }
  await page.setViewportSize({ width: 390, height: 700 });
  await mark(page, 3);
  const failedBookmark = row(page, 6).locator(".bookmark-turn");
  await failedBookmark.focus(); await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await failedBookmark.getAttribute("aria-pressed"), "true");
  const box = await failedBookmark.boundingBox(); assert.ok(box && box.x >= 0 && box.x + box.width <= 390);
  await open(page); assert.equal(await page.locator("#turn-bookmarks-list li").count(), 2);
  assert.equal(await entry(page, 6).locator("span").textContent(), "Duplicate useful prompt");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../turn-bookmarks-narrow.png"), scale: "css" });
  await page.keyboard.press("Escape");
  await mark(page, 7); await page.setViewportSize({ width: 1121, height: 758 });
  fixture.requestCommands({ target_directory: "/" });
  await editor.fill("Pending approval"); await editor.press("Enter");
  const approval = page.getByRole("button", { name: "Allow once", exact: true }); await approval.waitFor();
  await editor.fill("Keep queued"); await editor.press("Control+Enter");
  const queued = page.locator("#follow-ups").getByText("Keep queued", { exact: true }); await queued.waitFor();
  const answer = row(page, 3).locator(".answer p").first(); await answer.scrollIntoViewIfNeeded();
  await answer.evaluate(node => { const range = document.createRange(); range.selectNodeContents(node); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); });
  await page.locator("#add-quote").click(); await page.locator("#quotes").getByText("1 selection", { exact: true }).waitFor();
  await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Retain draft attachment") });
  await page.locator("#selected").getByText("draft.txt", { exact: true }).waitFor();
  const draft = "Retain rich draft\n".repeat(40);
  await editor.fill(draft); await editor.press("Control+End"); await page.keyboard.type("Z");
  await editor.press("Control+Shift+e");
  await editor.evaluate(node => { node.setSelectionRange(5, 12, "backward"); node.scrollTop = 100; });
  const before = await editor.evaluate(position), scroll = await transcript.evaluate(node => node.scrollTop);
  const effects = () => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
  const baseline = effects().length;
  await open(page); assert.equal(await entry(page, 7).locator("span").textContent(), "(No message text)");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../turn-bookmarks-wide.png"), scale: "css" });
  await panel(page).dispatchEvent("compositionstart"); await page.keyboard.press("Enter"); await page.keyboard.press("Escape");
  assert.ok(await panel(page).isVisible()); await panel(page).dispatchEvent("compositionend");
  for (const key of ["Control+Enter", "Shift+Enter", "Alt+Enter", "Control+Escape"]) {
    await page.keyboard.press(key); assert.ok(await panel(page).isVisible());
  }
  await page.keyboard.down("Escape"); await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.deepEqual(await editor.evaluate(position), before); assert.equal(await transcript.evaluate(node => node.scrollTop), scroll);
  assert.equal(await page.locator("#expand-prompt").getAttribute("aria-expanded"), "true");
  await editor.press("Control+z"); assert.equal(await editor.inputValue(), draft);
  await editor.press("Control+End"); await page.keyboard.type("Y"); await open(page);
  await entry(page, 6).focus(); await page.keyboard.down("Enter"); await panel(page).waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.ok(await row(page, 6).locator(".question").evaluate(node => node === document.activeElement));
  assert.equal(await page.locator("#expand-prompt").getAttribute("aria-expanded"), "false");
  await editor.focus(); await editor.press("Control+z"); assert.equal(await editor.inputValue(), draft);
  await row(page, 6).locator(".question").hover(); await row(page, 6).getByRole("button", { name: "Remove bookmark", exact: true }).click();
  await open(page); assert.equal(await entry(page, 6).count(), 0);
  await row(page, 3).locator(".bookmark-turn").evaluate(node => node.click()); await entry(page, 3).click();
  assert.match(await page.locator("#turn-bookmarks-error").textContent(), /bookmark was removed/);
  assert.ok(await panel(page).isVisible()); await entry(page, 7).click();
  assert.ok(await row(page, 7).locator(".question").evaluate(node => node === document.activeElement));
  await page.setViewportSize({ width: 390, height: 700 });
  await page.locator("#selected").getByRole("button", { name: /draft.txt/ }).click();
  const files = page.locator("#file-viewer"); await files.waitFor(); const fileFocus = await page.evaluateHandle(() => document.activeElement);
  await open(page); await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  assert.ok(await files.isVisible()); assert.ok(await fileFocus.evaluate(node => node === document.activeElement)); await fileFocus.dispose();
  await page.keyboard.press("Control+Shift+p");
  await page.getByRole("dialog", { name: "Command palette", exact: true }).getByRole("option").filter({ hasText: "Bookmarked turns…" }).click();
  const original = await row(page, 7).elementHandle(); await original.evaluate(node => node.replaceWith(node.cloneNode(true)));
  await entry(page, 7).click(); assert.match(await page.locator("#turn-bookmarks-error").textContent(), /turn is no longer available/);
  assert.ok(await files.isVisible()); await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await row(page, 7).evaluate((node, saved) => node.replaceWith(saved), original); await original.dispose();
  await open(page); await entry(page, 7).focus(); await page.keyboard.down(" "); await page.keyboard.down(" "); await page.keyboard.up(" ");
  assert.ok(await files.isHidden()); assert.ok(await approval.isVisible()); assert.ok(await queued.isVisible());
  assert.ok(await page.locator("#quotes").isVisible()); assert.equal(await editor.inputValue(), draft); assert.equal(effects().length, baseline);
  assert.deepEqual(errors, []); await desktop.close(true);
});

test("bookmarks survive chat switching, reject stale menu and palette offers, and clear on reload and restart", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page); const editor = page.locator("#prompt");
  for (const title of ["First bookmark chat", "Second bookmark chat"]) {
    if (title.startsWith("Second")) { await page.keyboard.press("Control+n"); await chooseModel(page); }
    await editor.fill(title); await editor.press("Enter"); await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    await finish(page, fixture); await mark(page, 1); await editor.fill(title + " unsent");
  }
  const first = page.getByRole("button", { name: "First bookmark chat", exact: true });
  const second = page.getByRole("button", { name: "Second bookmark chat", exact: true });
  await open(page); await first.evaluate(node => node.click()); await panel(page).waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "First bookmark chat unsent"); await open(page);
  assert.equal(await entry(page, 1).locator("span").textContent(), "First bookmark chat"); await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "View", exact: true }).click();
  const staleMenu = await page.getByRole("menuitem", { name: "Bookmarked turns…", exact: true }).elementHandle();
  await second.evaluate(node => node.click()); await staleMenu.evaluate(node => node.click()); await staleMenu.dispose();
  assert.ok(await panel(page).isHidden()); await page.keyboard.press("Control+Shift+p");
  const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
  const stalePalette = await palette.getByRole("option").filter({ hasText: "Bookmarked turns…" }).elementHandle();
  await first.evaluate(node => node.click()); await stalePalette.evaluate(node => node.click()); await stalePalette.dispose();
  assert.ok(await palette.isVisible()); assert.ok(await panel(page).isHidden()); await page.keyboard.press("Escape");
  await page.reload(); await first.waitFor(); await open(page); assert.ok(await page.locator("#turn-bookmarks-empty").isVisible());
  assert.match(await page.locator("#turn-bookmarks-empty").textContent(), /Bookmark turn beside an original prompt/);
  await page.keyboard.press("Escape"); await mark(page, 1); await desktop.close(true);
  const restarted = await launch();
  await restarted.page.getByRole("button", { name: "First bookmark chat", exact: true }).click();
  await open(restarted.page); assert.ok(await restarted.page.locator("#turn-bookmarks-empty").isVisible());
  await restarted.page.keyboard.press("Escape"); await restarted.close(true);
});
