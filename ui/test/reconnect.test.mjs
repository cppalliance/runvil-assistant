import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "./desktop.mjs";

test("a lost Allow needs a new decision and Stop ends the original turn", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const decisions = [];
  const requests = [];
  const stops = [];
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    socket.onMessage(message => {
      const data = JSON.parse(message);
      if (data.kind === "ask") requests.push(data.id);
      if (data.kind === "stop") stops.push(data.id);
      if (data.kind === "decide") {
        decisions.push(data);
        if (decisions.length === 1) return Promise.all([socket.close(), server.close()]);
      }
      server.send(message);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  fixture.requestCommands("echo private", "echo next");
  await prompt.fill("Two commands");
  await prompt.press("Enter");
  await page.getByRole("button", { name: "Allow once" }).evaluate(button => {
    window.staleApproval = button;
  });
  await page.getByRole("button", { name: "Allow once" }).click();
  await page.getByText("Connection lost. The request may have completed.").waitFor();
  await page.getByRole("button", { name: "Deny" }).waitFor();
  assert.equal(await page.locator(".approval").count(), 1);
  assert.equal(await page.locator(".approval pre").textContent(), "echo private");
  assert.equal(await prompt.inputValue(), "");
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(decisions.length, 1);
  await page.evaluate(() => window.staleApproval.click());
  await page.getByRole("button", { name: "Deny" }).click();
  await page.locator(".approval").getByText("echo next", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Two commands");
  assert.equal(await page.locator(".approval").count(), 0);
  assert.equal(requests.length, 1);
  assert.deepEqual(stops, requests);
  assert.deepEqual(decisions, ["once", "deny"].map(decision => ({ kind: "decide", id: requests[0], step: 1, decision })));
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});

test("rejoin an approval and a live response without replaying prompts or decisions", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let drop;
  let attempts = 0;
  let failures = 0;
  const sent = [];
  const reviews = [];
  const resumed = [];
  await page.routeWebSocket("**/socket", socket => {
    attempts++;
    if (failures > 0) {
      failures--;
      return socket.close();
    }
    const server = socket.connectToServer();
    drop = () => Promise.all([socket.close(), server.close()]);
    server.onMessage(message => {
      const event = JSON.parse(message);
      if (event.kind === "review") reviews.push([event.id, event.step]);
      if (event.kind === "ready" && event.resume) resumed.push(event.resume);
      socket.send(message);
    });
    socket.onMessage(data => {
      if (typeof data === "string" && data.startsWith("{")) {
        const command = JSON.parse(data);
        if (["ask", "decide", "stop"].includes(command.kind)) sent.push(command.kind);
      }
      server.send(data);
    });
  });
  await page.reload();
  const online = () => page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await online();
  const prompt = page.getByRole("textbox", { name: "Message" });
  const reply = page.locator(".answer").last();
  await chooseModel(page);
  await prompt.fill("Remember this exchange");
  await prompt.press("Enter");
  await reply.getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" before disconnect");
  await reply.getByText("Hello before disconnect", { exact: true }).waitFor();

  fixture.announce("Checking both commands.", "pwd", "echo next");
  await prompt.fill("Run both tools");
  await prompt.press("Enter");
  await page.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".approval").getByText("echo next", { exact: true }).waitFor();
  failures = 1;
  await drop();
  await page.getByText("Connection lost. The request may have completed.", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Run both tools");
  assert.equal(await page.locator(".approval").count(), 0);
  await prompt.fill("Typed while reconnecting");
  await online();
  assert.equal(attempts, 3);
  assert.deepEqual(sent, ["ask", "ask", "decide"]);
  assert.equal(await prompt.inputValue(), "Typed while reconnecting");
  assert.ok(await prompt.evaluate(node => node === document.activeElement));
  assert.equal(reviews.length, 2);
  assert.deepEqual(resumed, [{ id: reviews[1][0], approval: 2, steering: null, through: 5 }]);
  assert.equal(await page.locator(".approval").count(), 1);
  await page.locator(".approval").getByText("echo next", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Allow once" }).click();
  await reply.getByText("Hello", { exact: true }).waitFor();
  const followup = JSON.stringify(fixture.exchanges.at(-1).messages);
  assert.match(followup, /Hello before disconnect/);
  assert.match(followup, /Run both tools/);
  assert.match(followup, /echo next/);
  assert.equal(fixture.exchanges.length, 3);
  assert.equal(await page.getByText("Checking both commands.", { exact: true }).count(), 1);
  assert.deepEqual(sent, ["ask", "ask", "decide", "decide"]);

  await prompt.fill("Already typing another draft");
  failures = 3;
  await drop();
  await page.getByText("Reconnecting…", { exact: true }).waitFor();
  await page.getByText("Disconnected", { exact: true }).waitFor({ timeout: 12000 });
  assert.equal(attempts, 6);
  assert.equal(await prompt.inputValue(), "Already typing another draft");
  fixture.preview(" while offline");
  await page.getByRole("button", { name: "Reconnect" }).click();
  await online();
  assert.equal(attempts, 7);
  await reply.getByText("Hello while offline", { exact: true }).waitFor();
  assert.deepEqual(resumed[1], { id: reviews[1][0], approval: null, steering: null, through: 7 });
  assert.deepEqual(sent, ["ask", "ask", "decide", "decide"]);
  assert.equal(await page.locator(".approval").count(), 0);
  fixture.finish(" finished");
  await reply.getByText("Hello while offline finished", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  assert.equal(await prompt.inputValue(), "Already typing another draft");
  await desktop.close(true);
});
