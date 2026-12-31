import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const panel = page => page.getByRole("dialog", { name: "Go to turn", exact: true });
const number = page => panel(page).getByRole("textbox", { name: "Turn number", exact: true });
async function open(page) {
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Go to turn…", exact: true }).click();
  await panel(page).waitFor();
}
async function finish(page, fixture, reason = "stop") {
  fixture.finish(" done", 100, reason);
  await page.waitForFunction(() => !document.querySelector("#send.stop"));
}
const position = node => [node.selectionStart, node.selectionEnd, node.selectionDirection, node.scrollTop, node.scrollLeft];

test("Go to turn preserves rich drafts and approval, validates exact numbered rows, and restores Files cancellation", {
  skip: process.platform !== "win32", timeout: 120000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 }); await chooseModel(page);
  await page.getByRole("button", { name: "View", exact: true }).click();
  assert.ok(await page.getByRole("menuitem", { name: "Go to turn…", exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  const editor = page.locator("#prompt"), transcript = page.locator("#transcript");
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 80 }, scale: "css" });
  for (let turn = 1; turn <= 17; turn++) {
    await editor.fill(turn === 14 ? "" : turn >= 16 ? "Duplicate prompt" : `Prompt ${turn}\n${"Long answer context. ".repeat(20)}`);
    if (turn === 14) {
      await page.locator("#source").setInputFiles({ name: "image-only.png", mimeType: "image/png", buffer: png });
      await page.locator("#selected").getByRole("button", { name: "image-only.png", exact: true }).waitFor();
    }
    if (turn === 15) fixture.fail(403, "Fixture denied access");
    await editor.press("Enter");
    if (turn === 15) { await page.getByText(/provider denied access.*credentials/).waitFor(); continue; }
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    await finish(page, fixture, turn === 16 ? "length" : "stop");
  }
  fixture.requestCommands({ target_directory: "/" });
  await editor.fill("Duplicate prompt"); await editor.press("Enter");
  const approval = page.getByRole("button", { name: "Allow once", exact: true });
  await approval.waitFor();
  await editor.fill("Keep queued"); await editor.press("Control+Enter");
  const queued = page.locator("#follow-ups").getByText("Keep queued", { exact: true });
  await queued.waitFor();
  await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Retain this draft attachment") });
  await page.locator("#selected").getByText("draft.txt", { exact: true }).waitFor();
  const draft = "Keep this rich draft\n".repeat(50);
  await editor.fill(draft); await editor.press("Control+End"); await page.keyboard.type("Z");
  await editor.press("Control+Shift+e");
  await editor.evaluate(node => { node.setSelectionRange(5, 12, "backward"); node.scrollTop = 100; });
  const before = await editor.evaluate(position), scroll = await transcript.evaluate(node => node.scrollTop);
  const effects = () => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
  const baseline = effects().length;
  await open(page);
  assert.equal(await number(page).inputValue(), "");
  assert.equal(await page.locator("#go-to-turn-help").textContent(), "Enter a whole number from 1 to 18 in this chat.");
  await number(page).fill("14"); assert.equal(await page.locator("#go-to-turn-text").textContent(), "(No message text)");
  await number(page).fill("15"); assert.match(await page.locator("#go-to-turn-text").textContent(), /^Prompt 15/);
  for (const value of ["0", "19", "", "-1", "1.5", "1e1"]) {
    await number(page).fill(value); await number(page).press("Enter");
    assert.ok(await panel(page).isVisible());
    assert.ok(await page.locator("#go-to-turn-preview").isHidden());
    assert.equal(await number(page).getAttribute("aria-invalid"), "true");
  }
  await number(page).fill(""); await page.keyboard.type("18");
  assert.equal(await page.locator("#go-to-turn-preview-title").textContent(), "Turn 18");
  assert.equal(await page.locator("#go-to-turn-text").textContent(), "Duplicate prompt");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../go-to-turn-wide.png"), scale: "css" });
  assert.equal(await transcript.evaluate(node => node.scrollTop), scroll);
  await number(page).dispatchEvent("compositionstart");
  await number(page).press("Enter"); await number(page).press("Escape");
  assert.ok(await panel(page).isVisible());
  await number(page).dispatchEvent("compositionend");
  for (const key of ["Control+Enter", "Shift+Enter", "Alt+Enter", "Control+Escape"]) {
    await number(page).press(key); assert.ok(await panel(page).isVisible());
  }
  await page.keyboard.down("Escape"); await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.deepEqual(await editor.evaluate(position), before);
  assert.equal(await page.locator("#expand-prompt").getAttribute("aria-expanded"), "true");
  await editor.press("Control+z"); assert.equal(await editor.inputValue(), draft);
  await editor.press("Control+End"); await page.keyboard.type("X");
  await open(page); await number(page).fill(""); await page.keyboard.type("18");
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await editor.press("Control+z"); assert.equal(await editor.inputValue(), draft);

  await editor.press("Control+End"); await page.keyboard.type("Y");
  await open(page); await number(page).fill(""); await page.keyboard.type("18");
  const original = await page.locator("#transcript article").nth(17).elementHandle();
  await original.evaluate(node => node.replaceWith(node.cloneNode(true)));
  await number(page).press("Enter");
  assert.equal(await page.locator("#go-to-turn-error").textContent(), "That turn is no longer available. Close and reopen Go to turn to choose from current turns.");
  await number(page).fill("17"); await number(page).press("Enter");
  await panel(page).waitFor({ state: "hidden" });
  assert.ok(await page.locator("#transcript article").nth(16).locator(".question").first().evaluate(node => node === document.activeElement));
  await editor.focus(); await editor.press("Control+z"); assert.equal(await editor.inputValue(), draft);
  await page.locator("#transcript article").nth(17).evaluate((node, saved) => node.replaceWith(saved), original);
  await original.dispose();

  await page.setViewportSize({ width: 390, height: 700 });
  await page.locator("#selected").getByRole("button", { name: /draft.txt/ }).click();
  const files = page.locator("#file-viewer"); await files.waitFor();
  const fileFocus = await page.evaluateHandle(() => document.activeElement);
  await open(page); await number(page).fill("1");
  assert.ok(await files.isVisible());
  for (const control of [number(page), page.locator("#go-to-turn-help"), panel(page).getByRole("button", { name: "Go to turn", exact: true }),
    panel(page).getByRole("button", { name: "Cancel", exact: true })]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 700, JSON.stringify(box));
  }
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../go-to-turn-narrow.png"), scale: "css" });
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  assert.ok(await files.isVisible());
  assert.ok(await fileFocus.evaluate(node => node === document.activeElement));
  await fileFocus.dispose();
  await page.keyboard.press("Control+Shift+p");
  await page.getByRole("dialog", { name: "Command palette", exact: true }).getByRole("option").filter({ hasText: "Go to turn…" }).click();
  await number(page).fill("18");
  await page.keyboard.down("Enter"); await panel(page).waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.ok(await files.isHidden());
  assert.ok(await page.locator("#transcript article").nth(17).locator(".question").first().evaluate(node => node === document.activeElement));
  assert.ok(await approval.isVisible()); assert.ok(await queued.isVisible());
  assert.equal(await editor.inputValue(), draft); assert.equal(effects().length, baseline);
  await open(page); await number(page).fill("18");
  await page.locator("#create").evaluate(node => node.click());
  await panel(page).waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "");
  assert.equal(effects().length, baseline);
  await desktop.close(true);
});

test("Go to turn keeps its opening row numbers while a queued turn arrives", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  const editor = page.locator("#prompt");
  await editor.fill("First turn"); await editor.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await editor.fill("Second turn"); await editor.press("Control+Enter");
  await page.locator("#follow-ups").getByText("Second turn", { exact: true }).waitFor();
  await editor.fill("Retain this draft"); await open(page);
  fixture.finish(" first done");
  await page.locator("#transcript article").nth(1).locator(".question").getByText("Second turn", { exact: true }).waitFor();
  await number(page).fill("2"); await number(page).press("Enter");
  assert.ok(await panel(page).isVisible());
  assert.equal(await page.locator("#go-to-turn-help").textContent(), "Enter a whole number from 1 to 1 in this chat.");
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await open(page); await number(page).fill("2");
  assert.equal(await page.locator("#go-to-turn-text").textContent(), "Second turn");
  await panel(page).getByRole("button", { name: "Go to turn", exact: true }).click();
  assert.ok(await page.locator("#transcript article").nth(1).locator(".question").evaluate(node => node === document.activeElement));
  assert.equal(await editor.inputValue(), "Retain this draft");
  await finish(page, fixture); await desktop.close(true);
});

test("visible menu and palette offers cannot retarget another chat; changed selected text cancels safely", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await chooseModel(page);
  const editor = page.locator("#prompt");
  for (const title of ["First chat", "Second chat"]) {
    if (title === "Second chat") { await page.keyboard.press("Control+n"); await chooseModel(page); }
    await editor.fill(title); await editor.press("Enter");
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    await finish(page, fixture);
    await editor.fill(title + " unsent");
  }
  const first = page.getByRole("button", { name: "First chat", exact: true });
  const second = page.getByRole("button", { name: "Second chat", exact: true });
  await page.getByRole("button", { name: "View", exact: true }).click();
  const oldMenu = await page.getByRole("menuitem", { name: "Go to turn…", exact: true }).elementHandle();
  await first.evaluate(node => node.click()); await oldMenu.evaluate(node => node.click());
  await oldMenu.dispose();
  assert.ok(await panel(page).isHidden()); assert.equal(await editor.inputValue(), "First chat unsent");
  await page.keyboard.press("Control+Shift+p");
  const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
  const oldPalette = await palette.getByRole("option").filter({ hasText: "Go to turn…" }).elementHandle();
  await second.evaluate(node => node.click()); await oldPalette.evaluate(node => node.click());
  await oldPalette.dispose();
  assert.ok(await panel(page).isHidden()); assert.ok(await palette.isVisible());
  assert.equal(await editor.inputValue(), "Second chat unsent");
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const question = page.locator("#transcript .question").first();
  const selected = await question.evaluateHandle(node => {
    node.tabIndex = -1; node.focus();
    const text = node.querySelector(".prompt-text").firstChild;
    document.getSelection().setBaseAndExtent(text, 0, text, text.textContent.length);
    return text;
  });
  assert.ok(await question.evaluate(node => node === document.activeElement), "The source prompt owns focus before opening Go to turn");
  await open(page); await number(page).fill("1");
  await selected.evaluate(node => { node.textContent = "X"; });
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  assert.ok(await panel(page).isHidden());
  assert.ok(await question.evaluate(node => node === document.activeElement),
    await page.evaluate(() => document.activeElement?.outerHTML));
  assert.deepEqual(errors, []); assert.equal(await editor.inputValue(), "Second chat unsent");
  await selected.dispose(); await desktop.close(true);
});
