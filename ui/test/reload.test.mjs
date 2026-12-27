import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "./desktop.mjs";

test("reloading restores only the pending command decision and keeps the original turn stoppable", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const asks = [];
  const recovered = [];
  const decisions = [];
  const stops = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") asks.push({ thread: command.thread, id: command.id });
      if (command.recover) recovered.push(command.recover);
      if (command.kind === "decide") decisions.push([command.id, command.step, command.decision]);
      if (command.kind === "stop") stops.push(command.id);
      server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const ask = async text => {
    await prompt.click();
    await prompt.fill(text);
    await prompt.press("Enter");
  };
  const card = page.getByRole("region", { name: "Command approval" });
  const allow = card.getByRole("button", { name: "Allow once" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });

  // Each execution leaves a marker in this turn's private file copy.
  await page.locator("#source").setInputFiles({
    name: "calls.txt", mimeType: "text/plain", buffer: Buffer.from("seed\n"),
  });
  await page.locator("#selected").getByText("calls.txt").waitFor();
  const first = "echo first >> /calls.txt && cat /calls.txt";
  const second = "echo second >> /calls.txt && cat /calls.txt";
  fixture.requestCommands(first, second);
  await ask("Run both checks");
  await card.getByText(first, { exact: true }).waitFor();
  await allow.click();
  await card.getByText(second, { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("runvil.pendingTurn"))), asks[0]);

  // Observe between replay frames, before Playwright can query the final card.
  await page.addInitScript(() => {
    window.offeredCommands = new Set();
    new MutationObserver(() => {
      for (const card of document.querySelectorAll(".approval")) {
        if (card.querySelector("button:enabled")?.checkVisibility()) {
          window.offeredCommands.add(card.querySelector("pre").textContent);
        }
      }
    }).observe(document, { subtree: true, childList: true, attributeFilter: ["disabled", "hidden"] });
  });
  await page.reload();
  await card.getByText(second, { exact: true }).waitFor();
  await card.getByText(/File copy \/calls\.txt/).waitFor();
  assert.deepEqual(await page.evaluate(() => [...window.offeredCommands]), [second]);
  assert.deepEqual(await page.locator(".question .prompt-text").allTextContents(), ["Run both checks"]);
  assert.equal(await prompt.inputValue(), "");
  assert.equal(await card.count(), 1);
  assert.equal(fixture.exchanges.length, 1);
  await page.getByText("Ran a command", { exact: true }).click();
  await page.locator(".tool-group details > summary").click();
  assert.equal(await page.locator(".script pre").textContent(), first);
  await page.locator(".output").getByText("seed first", { exact: true }).waitFor();
  await allow.click();
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const outputs = await page.locator(".tool-group .output code").allTextContents();
  assert.deepEqual(outputs.map(text => text.trim().split(/\s+/)), [["seed", "first"], ["seed", "first", "second"]]);
  assert.equal(fixture.exchanges[1].messages.filter(message => message.role === "tool").length, 2);
  fixture.finish(" finished both");
  await answer.getByText("Hello finished both", { exact: true }).waitFor();
  await stop.waitFor({ state: "hidden" });

  fixture.requestCommands("echo canceled");
  await ask("Check once more");
  await card.getByText("echo canceled", { exact: true }).waitFor();
  assert.match(JSON.stringify(fixture.exchanges[2].messages), /Run both checks.*Hello finished both.*Check once more/);
  await page.reload();
  await card.getByText("echo canceled", { exact: true }).waitFor();
  await stop.click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Check once more");
  assert.equal(await card.count(), 0);
  assert.equal(asks.length, 2);
  assert.equal(asks[1].thread, asks[0].thread);
  assert.notEqual(asks[1].id, asks[0].id);
  assert.deepEqual(recovered, asks);
  assert.deepEqual(decisions, [[asks[0].id, 1, "once"], [asks[0].id, 2, "once"]]);
  assert.deepEqual(stops, [asks[1].id]);
  assert.equal(fixture.exchanges.length, 3);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("runvil.pendingTurn")), null);
  await desktop.close(true);
});

test("a reload recovers a committed reply and leaves a new draft alone", {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const final = Promise.withResolvers();
  const handshake = Promise.withResolvers();
  const asks = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let restoring = false;
    client.onMessage(async frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") asks.push(command.id);
      if (command.restore) {
        restoring = true;
        await handshake.promise;
      }
      server.send(frame);
    });
    server.onMessage(frame => {
      if (!restoring && JSON.parse(frame).kind === "answer") final.resolve();
      else client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Give me the result");
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" **once**");
  await final.promise;
  await page.reload();
  await prompt.fill("Written during authentication");
  handshake.resolve();
  const recovered = page.getByRole("button", { name: "Give me the result", exact: true });
  await recovered.waitFor();
  assert.equal(await prompt.inputValue(), "Written during authentication");
  await recovered.click();
  await page.locator(".answer strong").getByText("once", { exact: true }).waitFor();
  assert.equal(await page.locator(".question").count(), 1);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("runvil.pendingTurn")), null);
  assert.equal(asks.length, 1);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
