import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("a lost Allow needs a new decision and Stop ends the original turn", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const decisions = [];
  const requests = [];
  const stops = [];
  const reconnect = Promise.withResolvers();
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    socket.onMessage(async message => {
      const { kind, thread, id, step, request, decision, recover, key } = JSON.parse(message);
      if (recover?.length) await reconnect.promise;
      if (kind === "ask") requests.push({ thread, id });
      if (kind === "stop") stops.push(key);
      if (kind === "decide") {
        decisions.push([key, step, request, decision]);
        if (decisions.length === 1) return Promise.all([socket.close(), server.close()]);
      }
      server.send(message);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  fixture.requestCommands({ path: "/private.txt" }, { path: "/next.txt" });
  await prompt.fill("Two commands");
  await prompt.press("Enter");
  await page.getByRole("button", { name: "Allow once" }).evaluate(button => {
    window.staleApproval = button;
  });
  await page.getByRole("button", { name: "Allow once" }).click();
  await page.getByText("Connection lost. The request may have completed.").waitFor();
  // Resume while a different draft is selected. The recovered approval,
  // its decision and Stop still belong to the original chat and turn.
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await prompt.fill("Another draft");
  reconnect.resolve();
  await page.getByText("Permission requested · Read · Ctrl+Alt+A").waitFor();
  assert.equal(await prompt.inputValue(), "Another draft");
  await prompt.press("Control+Alt+a");
  await page.getByRole("button", { name: "Deny" }).waitFor();
  assert.equal(await page.locator(".approval").count(), 1);
  assert.equal(await page.locator(".approval dd").nth(1).textContent(), "/private.txt");
  assert.equal(await prompt.inputValue(), "");
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(decisions.length, 1);
  await page.evaluate(() => window.staleApproval.click());
  await page.getByRole("button", { name: "Deny" }).click();
  await page.locator(".approval").getByText("/next.txt", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Two commands");
  assert.equal(await page.locator(".approval").count(), 0);
  assert.equal(requests.length, 1);
  assert.deepEqual(stops, requests);
  assert.deepEqual(decisions, [[requests[0], 1, 1, "once"], [requests[0], 1, 1, "deny"]]);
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
  let dropsAfterReady = 0;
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
      const wire = JSON.parse(message);
      const event = wire.kind === "turn" ? wire.event : wire;
      if (event.kind === "permission") reviews.push([event.id, event.step]);
      if (event.kind === "resumed" && event.resume) resumed.push(event.resume);
      socket.send(message);
      if (event.kind === "resumed" && dropsAfterReady > 0) {
        dropsAfterReady--;
        return drop();
      }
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

  fixture.announce("Checking both commands.", { path: "/probe.txt" }, { path: "/next.txt" });
  await prompt.fill("Run both tools");
  await prompt.press("Enter");
  await page.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".approval").getByText("/next.txt", { exact: true }).waitFor();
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
  assert.deepEqual(resumed, [{ id: reviews[1][0], approval: { step: 2, request: 1 }, approvalsForTurn: false, steering: null, through: 8 }]);
  assert.equal(await page.locator(".approval").count(), 1);
  await page.locator(".approval").getByText("/next.txt", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Allow once" }).click();
  await reply.getByText("Hello", { exact: true }).waitFor();
  const followup = JSON.stringify(fixture.exchanges.at(-1).messages);
  assert.match(followup, /Hello before disconnect/);
  assert.match(followup, /Run both tools/);
  assert.match(followup, /next.txt/);
  assert.equal(fixture.exchanges.length, 3);
  assert.equal(await page.getByText("Checking both commands.", { exact: true }).count(), 1);
  assert.deepEqual(sent, ["ask", "ask", "decide", "decide"]);

  await prompt.fill("Already typing another draft");
  // Every retry authenticates but closes before the turn makes progress.
  dropsAfterReady = 3;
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
  assert.deepEqual(resumed.slice(1), Array(4).fill({
    id: reviews[1][0], approval: null, approvalsForTurn: false, steering: null, through: 11,
  }));
  assert.deepEqual(sent, ["ask", "ask", "decide", "decide"]);
  assert.equal(await page.locator(".approval").count(), 0);
  fixture.finish(" finished");
  await reply.getByText("Hello while offline finished", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  assert.equal(await prompt.inputValue(), "Already typing another draft");
  await desktop.close(true);
});
