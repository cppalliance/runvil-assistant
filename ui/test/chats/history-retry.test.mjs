import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("Reconnect completes partial history while keeping newer text and saved queues paused", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const prompt = page.locator("#prompt");
  await chooseModel(page);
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
  assert.deepEqual(commands.filter(kind => ["ask", "askQueued", "steer", "decide", "stop"].includes(kind)), []);
  assert.equal(fixture.exchanges.length, 2, "history retry admits no model requests");
  await desktop.close(true);
});
