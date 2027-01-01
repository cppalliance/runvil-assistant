import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

for (const alternate of [false, true]) test(`${alternate ? "Alternate" : "Selected"} steering preserves one identity through lost confirmation and reconnect`, {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  let lost = false;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      server.send(frame);
    });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      if (wire.kind === "turn" && wire.event.kind === "steered" && !lost) {
        lost = true;
        return Promise.all([client.close(), server.close()]);
      }
      client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.locator("#prompt"), mode = page.getByLabel("Follow-up", { exact: true });
  const rows = page.locator("#follow-ups li"), queue = page.locator("#follow-ups");
  fixture.announce("Check permission.", { path: "/private.txt" });
  await prompt.fill("Describe the project");
  await prompt.press("Control+Shift+Enter");
  assert.equal(commands.filter(c => c.kind === "ask").length, 0, "Idle inversion never starts a turn");
  await prompt.press("Enter");
  const deny = page.getByRole("button", { name: "Deny", exact: true });
  await deny.waitFor();
  assert.equal(await mode.inputValue(), "queue");

  await prompt.fill("Queued by default");
  await prompt.press("Enter");
  await rows.first().waitFor();
  assert.equal(await prompt.inputValue(), "");
  await queue.getByRole("button", { name: "Delete queued message 1", exact: true }).click();
  await prompt.fill("Queued by inversion");
  await prompt.evaluate(node => node.setSelectionRange(2, 8, "backward"));
  await mode.selectOption("steer");
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]), [2, 8, "backward"]);
  await prompt.press("Control+Shift+Enter");
  await rows.first().waitFor();
  assert.equal(commands.filter(c => c.kind === "steer").length, 0);
  await queue.getByRole("button", { name: "Delete queued message 1", exact: true }).click();

  await prompt.fill("Keep it short");
  await prompt.dispatchEvent("compositionstart");
  await prompt.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, shiftKey: true, bubbles: true });
  await prompt.dispatchEvent("compositionend");
  await prompt.dispatchEvent("keydown", { key: "Enter", ctrlKey: true, shiftKey: true, repeat: true, bubbles: true });
  assert.equal(await prompt.inputValue(), "Keep it short");
  assert.equal(await rows.count(), 0);
  await mode.selectOption(alternate ? "queue" : "steer");
  if (alternate) await prompt.dispatchEvent("keydown", { key: "Enter", metaKey: true, shiftKey: true, bubbles: true });
  else await prompt.press("Control+Enter");
  await queue.locator('li[aria-busy="true"]').waitFor();
  assert.equal(await prompt.inputValue(), "");
  assert.ok(await deny.isVisible(), "Steering does not answer the pending permission");
  await prompt.fill("Separate newer draft");
  await mode.selectOption("steer");
  assert.ok(await page.locator("#queue").isDisabled());
  await prompt.press("Control+Enter");
  assert.equal(await prompt.inputValue(), "Separate newer draft");
  assert.equal(commands.filter(c => c.kind === "steer").length, 1);
  await prompt.press("Control+n");
  await prompt.fill("Other chat draft");
  await prompt.press("Control+Shift+Enter");
  assert.equal(commands.filter(c => c.kind === "steer").length, 1);
  assert.equal(await prompt.inputValue(), "Other chat draft");
  await page.getByRole("button", { name: "Describe the project", exact: true }).click();
  assert.equal(await prompt.inputValue(), "Separate newer draft");
  assert.equal(await mode.inputValue(), "steer");
  await deny.click();
  await page.locator(".question").getByText("Keep it short", { exact: true }).waitFor();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const steers = commands.filter(c => c.kind === "steer");
  assert.equal(steers.length, 1);
  assert.equal(await rows.count(), 0);
  assert.ok(lost);
  assert.equal(await prompt.inputValue(), "Separate newer draft");
  assert.equal(await mode.inputValue(), "steer");
  await prompt.evaluate(node => node.setSelectionRange(2, 8, "backward"));
  await mode.focus();
  fixture.finish(" concise");
  await page.locator(".answer").getByText("Hello concise", { exact: true }).waitFor();
  assert.deepEqual(await prompt.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd, node.selectionDirection]), [true, 2, 8, "backward"]);
  await desktop.close(true);
});

test("rejected draft steering stays uncertain until explicit dismissal after the turn", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "steer") client.send(JSON.stringify({ kind: "steerRejected", key: command.key, request: command.request, message: "Response no longer accepts instructions" }));
      else server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.locator("#prompt"), queue = page.locator("#follow-ups");
  await prompt.fill("Start rejection scenario"); await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await page.getByLabel("Follow-up", { exact: true }).selectOption("steer");
  await prompt.fill("Retained instruction"); await prompt.press("Control+Enter");
  const reference = queue.locator(".idle-draft");
  await reference.getByText(/Saved queued message needs review/).waitFor();
  assert.ok(await queue.getByRole("button", { name: "Steer", exact: true }).isHidden());
  const dismiss = reference.getByRole("button", { name: "Dismiss saved queued reference", exact: true });
  assert.ok(await dismiss.isDisabled());
  await prompt.fill("Newer composer draft");
  await prompt.press("Control+Enter");
  assert.equal(commands.filter(c => c.kind === "steer").length, 1);
  fixture.finish(" rejected");
  await page.locator(".answer-actions").last().waitFor();
  assert.equal(await prompt.inputValue(), "Newer composer draft");
  assert.ok(await queue.getByRole("button", { name: "Resume", exact: true }).isDisabled());
  await dismiss.click();
  await reference.waitFor({ state: "detached" });
  assert.equal(commands.filter(c => c.kind === "steer").length, 1);
  assert.equal(commands.filter(c => c.kind === "askQueued").length, 0);
  assert.equal(await prompt.inputValue(), "Newer composer draft");
  await desktop.close(true);
});

test("chosen Steer keeps rich drafts and queued edits while Ctrl+Enter settings remain authoritative", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  const prompt = page.locator("#prompt"), mode = page.getByLabel("Follow-up", { exact: true });
  await prompt.fill("Start");
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await page.keyboard.press("Control+Comma");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("combobox", { name: "Send message with", exact: true }).selectOption("ctrlEnter");
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "hidden" });
  await prompt.fill("Newline before queue");
  await prompt.press("Enter");
  assert.equal(await prompt.inputValue(), "Newline before queue\n");
  assert.equal(await page.locator("#follow-ups li").count(), 0);
  await prompt.fill("Queue with configured shortcut");
  await prompt.press("Control+Enter");
  await page.locator("#follow-ups li").first().waitFor();
  assert.equal(await prompt.inputValue(), "");
  await page.locator("#follow-ups").getByRole("button", { name: "Delete queued message 1", exact: true }).click();
  await mode.selectOption("steer");
  await prompt.fill("Rich follow-up");
  await page.locator("#source").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Keep attached") });
  await page.locator("#selected").getByRole("button", { name: "Open file note.txt", exact: true }).waitFor();
  assert.ok(await page.locator("#queue").isDisabled());
  await prompt.press("Control+Enter");
  assert.equal(await prompt.inputValue(), "Rich follow-up");
  await prompt.press("Enter");
  assert.equal(await prompt.inputValue(), "Rich follow-up\n");
  await prompt.fill("Rich follow-up");
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.setViewportSize({ width: 390, height: 760 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    const bounds = await mode.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391 && bounds.y >= 0 && bounds.y + bounds.height <= 760);
    const reason = await page.locator("#follow-up-reason").boundingBox();
    assert.ok(reason && reason.x >= 0 && reason.x + reason.width <= 391 && reason.y >= 0 && reason.y + reason.height <= 760);
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `follow-up-${theme}.png`), scale: "css" });
  }
  await prompt.press("Control+Shift+Enter");
  const queue = page.locator("#follow-ups");
  await queue.getByText("note.txt · Rich follow-up", { exact: true }).waitFor();
  await queue.getByRole("button", { name: "Queued message actions" }).click();
  await queue.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  await prompt.press("Control+Shift+Enter");
  assert.equal(await prompt.inputValue(), "Rich follow-up");
  await prompt.press("Control+Enter");
  assert.equal(await prompt.inputValue(), "");
  await page.locator("#send").click();
  await page.getByText("Stopped", { exact: true }).first().waitFor();
  fixture.finish(" stopped");
  await desktop.close(true);
});
