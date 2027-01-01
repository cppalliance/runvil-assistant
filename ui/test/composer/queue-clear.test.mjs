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
  await page.reload();
  await chooseModel(page);
}
async function add(page, text) {
  await page.locator("#prompt").fill(text);
  await page.locator("#prompt").press("Control+Enter");
}

test("Clear queue cancels without changing rich rows or draft and confirms without submitting held Enter", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  await observe(page, commands);
  const prompt = page.locator("#prompt"), queue = page.locator("#follow-ups");
  const clear = queue.getByRole("button", { name: "Clear queue", exact: true });
  const dialog = page.getByRole("dialog", { name: "Clear 2 queued messages?", exact: true });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await prompt.fill("Continue this response"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await page.locator("#source").setInputFiles({ name: "queued.txt", mimeType: "text/plain", buffer: Buffer.from("Queued file contents") });
  await page.locator("#selected").getByText("queued.txt", { exact: true }).waitFor();
  await add(page, "Queued with file"); await add(page, "Second waiting message");
  assert.ok(await clear.isHidden());
  await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Keep draft file contents") });
  await page.locator("#selected").getByText("draft.txt", { exact: true }).waitFor();
  await prompt.fill("Keep this current draft");
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  const rows = await queue.locator("li > span").allTextContents();
  const draft = await selection(prompt);
  await clear.click(); await dialog.waitFor();
  assert.ok(await cancel.evaluate(node => node === document.activeElement));
  await page.keyboard.down("Enter"); await dialog.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.deepEqual(await queue.locator("li > span").allTextContents(), rows);
  assert.deepEqual(await selection(prompt), draft);
  assert.deepEqual(consequential(commands).map(command => command.kind), ["ask"]);
  for (const theme of ["light", "dark"]) {
    await prompt.press("Control+Comma");
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
    await settings.getByRole("combobox", { name: "Appearance" }).selectOption(theme);
    await page.keyboard.press("Escape"); await settings.waitFor({ state: "hidden" });
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 758 });
      await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
      await clear.click(); await dialog.waitFor();
      await dialog.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
      const bounds = await dialog.evaluate(node => { const r = node.getBoundingClientRect();
        return { left: r.left, right: r.right, bottom: r.bottom, top: r.top, width: innerWidth, height: innerHeight, overflow: node.scrollWidth - node.clientWidth }; });
      assert.ok(bounds.left >= 0 && bounds.right <= bounds.width + 1 && bounds.top >= 0 && bounds.bottom <= bounds.height + 1, JSON.stringify(bounds));
      assert.ok(bounds.overflow <= 1);
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `queue-clear-${theme}-${width}.png`), scale: "css" });
      await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(await queue.locator("li > span").allTextContents(), rows);
      assert.deepEqual(await selection(prompt), draft);
    }
  }
  await clear.click(); await dialog.waitFor();
  await dialog.getByRole("button", { name: "Clear queue", exact: true }).focus();
  await page.keyboard.down("Enter"); await dialog.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.ok(await queue.isHidden());
  assert.deepEqual(await selection(prompt), draft);
  assert.ok(await prompt.evaluate(node => node === document.activeElement));
  assert.ok(await page.locator("#selected").getByText("draft.txt", { exact: true }).isVisible());
  assert.deepEqual(consequential(commands).map(command => command.kind), ["ask"]);
  await page.waitForFunction(() => document.querySelector("#follow-ups").hidden);
  assert.ok(commands.some(command => command.kind === "rememberFollowUp" && Array.isArray(command.queue) && command.queue.length === 0));
  fixture.finish(" finished"); await page.locator(".answer-actions").last().waitFor();
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});

test("a chat switch retires Clear queue review while pending approval and both drafts remain untouched", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  await observe(page, commands);
  fixture.announce("Review before reading.", { path: "/private.txt" });
  const prompt = page.locator("#prompt"), queue = page.locator("#follow-ups");
  await prompt.fill("Reviewed queue owner"); await page.locator("#send").click();
  const deny = page.getByRole("button", { name: "Deny", exact: true }); await deny.waitFor();
  await add(page, "First waiting"); await add(page, "Second waiting");
  await prompt.fill("Original draft");
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  const clear = queue.getByRole("button", { name: "Clear queue", exact: true });
  const dialog = page.getByRole("dialog", { name: "Clear 2 queued messages?", exact: true });
  await clear.click(); await dialog.waitFor();
  // Exercise a host-driven navigation change while the modal owns interaction.
  await dialog.locator("form").evaluate(form => {
    window.staleClear = form.onsubmit;
    document.querySelector("#create").click();
  });
  await dialog.waitFor({ state: "hidden" });
  await prompt.fill("Independent draft");
  await page.evaluate(() => window.staleClear(new Event("submit", { cancelable: true })));
  assert.equal(await prompt.inputValue(), "Independent draft");
  await page.locator("nav .chat").filter({ hasText: /^Reviewed queue owner$/ }).click();
  assert.equal(await prompt.inputValue(), "Original draft");
  assert.equal(await queue.getByRole("listitem").count(), 2);
  await clear.click(); await dialog.waitFor();
  await page.evaluate(() => window.staleClear(new Event("submit", { cancelable: true })));
  assert.ok(await dialog.isVisible()); assert.equal(await queue.getByRole("listitem").count(), 2);
  await page.keyboard.down("Escape"); await dialog.waitFor({ state: "hidden" });
  await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.ok(await deny.isEnabled());
  assert.deepEqual(consequential(commands).map(command => command.kind), ["ask"]);
  await deny.click(); await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" denied"); await page.locator(".answer-actions").last().waitFor();
  assert.deepEqual(consequential(commands).map(command => command.kind), ["ask", "decide"]);
  assert.equal(commands.find(command => command.kind === "decide").decision, "deny");
  assert.equal(fixture.exchanges.length, 2, "Denied tool output continues the same user turn");
  await desktop.close(true);
});
