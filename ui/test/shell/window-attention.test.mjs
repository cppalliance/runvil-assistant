import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("Native attention capability and Activity preserve the draft and exact unanswered review", {
  skip: process.platform !== "win32", timeout: 70000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], permissions = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "turn" && event.event.kind === "permission") permissions.push(event);
      client.send(frame);
    });
  });
  await page.reload(); await chooseModel(page);
  assert.equal(await page.evaluate(() => window.isTauri), true);
  const prompt = page.locator("#prompt"), activity = page.locator("#activity-overview");
  // Exercise the real restricted native capability. Unit tests cover automatic
  // dispatch and injected native failure; Tauri's invoke property is immutable.
  const nativeAttention = value => page.evaluate(value => window.__TAURI_INTERNALS__.invoke(
    "plugin:window|request_user_attention", { label: "main", value }), value);
  const decisions = () => commands.filter(command => command.kind === "decide");
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Review me") });
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  await prompt.fill("Needs my review"); await page.locator("#send").click();
  await page.locator(".approval").getByText("/review.txt", { exact: true }).waitFor();
  await nativeAttention({ type: "Critical" });
  await page.locator("#create").click(); await prompt.fill("Keep my other draft");
  const selected = await page.locator('nav .chat[aria-current="page"]').textContent();
  const readCommands = commands.filter(command => command.kind === "setReadState").length;
  const beforeActivity = await page.locator("#activity-toggle").getAttribute("aria-label");
  await prompt.focus();
  await page.keyboard.press("Control+Comma");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("button", { name: "General", exact: true }).click();
  const attention = settings.getByRole("combobox", { name: "Taskbar attention" });
  for (const mode of ["approvals", "off", "all"]) {
    await attention.selectOption(mode);
    assert.equal(await prompt.inputValue(), "Keep my other draft");
    assert.equal(await page.locator("#activity-toggle").getAttribute("aria-label"), beforeActivity);
    assert.equal(commands.filter(command => command.kind === "setReadState").length, readCommands);
    assert.equal(decisions().length, 0);
  }
  await page.keyboard.press("Escape");
  assert.equal(await page.locator('nav .chat[aria-current="page"]').textContent(), selected);
  await prompt.focus();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await nativeAttention(null);
  assert.equal(await prompt.inputValue(), "Keep my other draft");
  assert.equal(await prompt.evaluate(node => document.activeElement === node), true);
  assert.equal(decisions().length, 0);
  await page.locator("#activity-toggle").click();
  await activity.locator("li button").filter({ hasText: "Needs my review" }).click();
  const approval = page.locator(".approval");
  assert.equal(await approval.evaluate(node => document.activeElement === node), true);
  assert.equal(decisions().length, 0);

  // Returning a second time still requires a separate, explicit decision.
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  await approval.getByRole("button", { name: "Deny", exact: true }).click();
  await page.waitForFunction(() => !!document.querySelector(".approval button"));
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  assert.equal(decisions().length, 1);
  assert.deepEqual(decisions()[0].key, permissions[0].key);
  assert.equal(decisions()[0].request, permissions[0].event.request);
  await page.locator("nav .chat").filter({ hasText: "Keep my other draft" }).click();
  assert.equal(await prompt.inputValue(), "Keep my other draft");
  await page.locator("#activity-toggle").click();
  await activity.locator("li button").filter({ hasText: "Needs my review" }).click();
  assert.equal(await approval.evaluate(node => document.activeElement === node), true);
  assert.equal(decisions().length, 1);
  await approval.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" finished");
  await page.locator(".answer").last().getByText("Hello finished", { exact: true }).waitFor();
  await nativeAttention({ type: "Informational" });
  await nativeAttention(null);
  assert.equal(decisions().length, 2);
  assert.equal(decisions()[1].request, permissions[1].event.request);
  await desktop.close(true);
});
