import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 75000 };
const selection = prompt => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
async function observe(page, commands) {
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => client.send(frame));
  });
  await page.reload(); await chooseModel(page);
}
async function add(page, text) {
  await page.locator("#prompt").fill(text); await page.locator("#prompt").press("Control+Enter");
}

test("queued deletion Undo restores rich rows paused and preserves the newer draft through held Enter", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  await observe(page, commands);
  const prompt = page.locator("#prompt"), queue = page.locator("#follow-ups");
  await prompt.fill("Wait while I review queued messages"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await page.locator("#source").setInputFiles({ name: "queued.txt", mimeType: "text/plain", buffer: Buffer.from("Keep queued file contents") });
  await page.locator("#selected").getByText("queued.txt", { exact: true }).waitFor();
  await add(page, "Rich first row"); await add(page, "Second waiting row");
  const rows = await queue.locator("li > span").allTextContents();
  await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Keep newer draft contents") });
  await page.locator("#selected").getByText("draft.txt", { exact: true }).waitFor();
  await prompt.fill("Current independent draft"); await prompt.evaluate(node => node.setSelectionRange(2, 11, "backward"));
  const draft = await selection(prompt);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  for (const theme of ["light", "dark"]) {
    await prompt.press("Control+Comma");
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
    await settings.getByRole("combobox", { name: "Appearance" }).selectOption(theme);
    await page.keyboard.press("Escape"); await settings.waitFor({ state: "hidden" });
    await prompt.evaluate(node => node.setSelectionRange(2, 11, "backward"));
    await queue.getByRole("button", { name: "Delete queued message 1", exact: true }).click();
    await undo.waitFor(); await undo.focus();
    assert.deepEqual(await selection(prompt), draft);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 758 });
      const bounds = await undo.locator("..").locator("..").evaluate(node => { const r = node.getBoundingClientRect();
        return { left: r.left, right: r.right, bottom: r.bottom, top: r.top, width: innerWidth, height: innerHeight, overflow: node.scrollWidth - node.clientWidth }; });
      assert.ok(bounds.left >= 0 && bounds.right <= bounds.width + 1 && bounds.top >= 0 && bounds.bottom <= bounds.height + 1, JSON.stringify(bounds));
      assert.ok(bounds.overflow <= 1);
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `queue-delete-${theme}-${width}.png`), scale: "css" });
    }
    await page.keyboard.down("Enter"); await undo.waitFor({ state: "hidden" });
    await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
    assert.deepEqual(await queue.locator("li > span").allTextContents(), rows);
    assert.equal(await queue.locator("p").first().textContent(), "Queue paused");
    assert.deepEqual(await selection(prompt), draft);
    assert.ok(await prompt.evaluate(node => node === document.activeElement));
    assert.ok(await page.locator("#selected").getByText("draft.txt", { exact: true }).isVisible());
    assert.deepEqual(consequential(commands).map(command => command.kind), ["ask"]);
  }
  fixture.finish(" finished"); await page.locator(".answer-actions").last().waitFor();
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(await queue.getByRole("listitem").count(), 2);
  await desktop.close(true);
});

test("dismissal, chat changes, and Clear queue retire captured deletion Undo without extra commands", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  await observe(page, commands);
  const prompt = page.locator("#prompt"), queue = page.locator("#follow-ups");
  await prompt.fill("Deletion owner"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  for (const text of ["First", "Second", "Third", "Fourth"]) await add(page, text);
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  await prompt.fill("Preserved owner draft"); await prompt.evaluate(node => node.setSelectionRange(2, 7, "backward"));
  const draft = await selection(prompt), undo = page.getByRole("button", { name: "Undo", exact: true });
  await queue.getByRole("button", { name: "Delete queued message 1", exact: true }).click();
  await undo.evaluate(node => { window.staleDelete = node.onclick; });
  const dismiss = page.getByRole("button", { name: "Dismiss notification", exact: true });
  await dismiss.focus(); await page.keyboard.down("Enter"); await undo.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await page.evaluate(() => window.staleDelete()); assert.equal(await queue.getByRole("listitem").count(), 3);
  assert.deepEqual(await selection(prompt), draft);
  await queue.getByRole("button", { name: "Delete queued message 1", exact: true }).click();
  await undo.evaluate(node => { window.staleDelete = node.onclick; });
  await page.locator("#create").click(); await prompt.fill("Other chat draft");
  await page.evaluate(() => window.staleDelete()); assert.equal(await prompt.inputValue(), "Other chat draft");
  await page.locator("nav .chat").filter({ hasText: /^Deletion owner$/ }).click();
  assert.equal(await queue.getByRole("listitem").count(), 2); assert.ok(await undo.isHidden());
  await page.evaluate(() => window.staleDelete()); assert.equal(await queue.getByRole("listitem").count(), 2);
  await queue.getByRole("button", { name: "Delete queued message 1", exact: true }).click();
  await undo.evaluate(node => { window.staleDelete = node.onclick; });
  await queue.getByRole("button", { name: "Clear queue", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Clear 1 queued message?", exact: true });
  await dialog.getByRole("button", { name: "Clear queue", exact: true }).click();
  await page.evaluate(() => window.staleDelete()); assert.ok(await queue.isHidden()); assert.ok(await undo.isHidden());
  assert.equal(await prompt.inputValue(), "Preserved owner draft");
  assert.deepEqual(consequential(commands).map(command => command.kind), ["ask"]);
  fixture.finish(" finished"); await page.locator(".answer-actions").last().waitFor();
  assert.equal(fixture.exchanges.length, 1); await desktop.close(true);
});
