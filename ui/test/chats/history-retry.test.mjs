import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("Reconnect completes partial history while keeping newer text and saved queues paused", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt");
  const historyNotice = page.locator("#history-error");
  await chooseModel(page);
  assert.equal(await historyNotice.isHidden(), true);
  await prompt.fill("History retry conversation");
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" first saved answer");
  await page.locator(".answer").last().getByText("Hello first saved answer", { exact: true }).waitFor();
  await prompt.fill("Second saved turn");
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  for (const text of ["First waiting instruction", "Second waiting instruction"]) {
    await prompt.fill(text);
    await prompt.press("Control+Enter");
  }
  await page.getByRole("button", { name: "Pause queue", exact: true }).click();
  fixture.finish(" second saved answer");
  await page.locator(".answer").last().getByText("Hello second saved answer", { exact: true }).waitFor();

  let fail = true, attempts = 0;
  const exhausted = Promise.withResolvers(), commands = [];
  // Inject the server's HistoryError + close sequence after one real stored
  // turn. This tests the UI recovery path, not a physical journal read failure.
  await page.routeWebSocket("**/socket", client => {
    const attempt = ++attempts;
    const server = client.connectToServer();
    let failed = false;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command.kind ?? "hello");
      server.send(frame);
    });
    server.onMessage(async frame => {
      if (failed) return;
      const event = JSON.parse(frame);
      client.send(frame);
      if (fail && event.kind === "history") {
        failed = true;
        client.send(JSON.stringify({ kind: "historyError", message: "Could not read the saved conversation." }));
        await Promise.all([client.close(), server.close()]);
        if (attempt === 4) exhausted.resolve();
      }
    });
  });
  await page.reload();
  const notice = page.locator("#connection");
  await notice.getByText("Could not read the saved conversation. Choose Reconnect to retry.", { exact: true }).waitFor();
  await historyNotice.waitFor();
  assert.equal(await historyNotice.innerText(), "Chat history is incomplete. Loaded chats are still available. Check the connection message below the message box.");
  await page.locator("#recents").click();
  assert.equal(await page.locator("#chats").isHidden(), true);
  assert.equal(await historyNotice.isVisible(), true, "collapsing chat sections keeps the history warning visible");
  await page.locator("#recents").click();
  await page.locator("nav .chat").filter({ hasText: "History retry conversation" }).click();
  await page.locator(".answer").getByText("Hello first saved answer", { exact: true }).waitFor();
  assert.equal(await page.locator(".answer").count(), 1);
  await prompt.fill("Newer draft while history is unavailable");
  await exhausted.promise;
  await page.getByRole("button", { name: "Reconnect", exact: true }).waitFor();
  assert.equal(attempts, 4, "history failure uses the existing bounded automatic retries");
  assert.equal(await page.locator(".answer").count(), 1, "partial retries cannot duplicate loaded turns");
  assert.equal(await prompt.inputValue(), "Newer draft while history is unavailable");
  assert.equal(await page.locator("#send").isDisabled(), true);
  assert.equal(await historyNotice.isVisible(), true, "the notice survives bounded automatic retries");
  if (process.env.ASSISTANT_SCREENSHOT) {
    for (const theme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `history-error-desktop-${theme}.png`), scale: "css" });
    }
  }
  await page.setViewportSize({ width: 390, height: 758 });
  await page.getByRole("button", { name: "Show sidebar", exact: true }).click();
  await historyNotice.waitFor();
  assert.match(await historyNotice.innerText(), /Hide the sidebar first\./);
  const bounds = await historyNotice.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  if (process.env.ASSISTANT_SCREENSHOT) {
    for (const theme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `history-error-narrow-${theme}.png`), scale: "css" });
    }
  }
  await page.getByRole("button", { name: "Hide sidebar", exact: true }).click();
  assert.equal(await page.locator("#sidebar").isHidden(), true);
  assert.equal(await notice.isVisible(), true);
  assert.equal(await prompt.inputValue(), "Newer draft while history is unavailable");

  fail = false;
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  await page.locator(".answer").getByText("Hello second saved answer", { exact: true }).waitFor();
  assert.equal(attempts, 5);
  assert.equal(await page.locator(".answer").count(), 2);
  assert.equal(await prompt.inputValue(), "Newer draft while history is unavailable");
  await page.locator("#follow-ups").getByText("Queue paused", { exact: true }).waitFor();
  assert.equal(await page.locator("#follow-ups li").count(), 2);
  assert.match(await page.locator("#follow-ups").innerText(), /First waiting instruction/);
  assert.match(await page.locator("#follow-ups").innerText(), /Second waiting instruction/);
  assert.equal(await page.getByRole("button", { name: "Resume", exact: true }).isEnabled(), true);
  assert.equal(await page.getByRole("button", { name: "Reconnect", exact: true }).isVisible(), false);
  await page.getByRole("button", { name: "Show sidebar", exact: true }).click();
  assert.equal(await historyNotice.isHidden(), true, "successful history completion clears the sidebar warning");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "history-recovered-narrow.png"), scale: "css" });
  }
  await page.setViewportSize({ width: 1121, height: 758 });
  assert.equal(await historyNotice.isHidden(), true);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "history-recovered-desktop.png"), scale: "css" });
  }
  assert.deepEqual(commands.filter(kind => ["ask", "askQueued", "steer", "decide", "stop"].includes(kind)), []);
  assert.equal(fixture.exchanges.length, 2, "history retry admits no model requests");
  await desktop.close(true);
});
