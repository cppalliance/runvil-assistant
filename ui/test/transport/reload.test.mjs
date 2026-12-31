import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("reload keeps the pending decision and its unsent follow-up without sending either", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const asks = [];
  const recovered = [];
  const decisions = [];
  const stops = [];
  const followUps = [];
  const leaks = [];
  let loseClear = false;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") asks.push({ thread: command.thread, id: command.id });
      if (command.recover?.length) recovered.push(...command.recover.map(item => item.key));
      if (command.kind === "decide") decisions.push([command.key, command.step, command.decision]);
      if (command.kind === "stop") stops.push(command.key);
      if (command.kind === "rememberFollowUp") {
        if (loseClear && command.text === "") {
          loseClear = false;
          return Promise.all([client.close(), server.close()]);
        }
        followUps.push([command.key, command.text]);
      } else if (frame.includes("private-follow-up")) leaks.push(command.kind);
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
  const card = page.getByRole("region", { name: "Permission requested · Read" });
  const allow = card.getByRole("button", { name: "Allow once" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const queue = page.getByRole("region", { name: "Queued messages" });
  const checkStorage = async () => {
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage])), /private-follow-up/);
  };

  await page.locator("#source").setInputFiles([
    { name: "first.txt", mimeType: "text/plain", buffer: Buffer.from("seed first\n") },
    { name: "second.txt", mimeType: "text/plain", buffer: Buffer.from("seed second\n") },
  ]);
  await page.locator("#selected").getByText("second.txt").waitFor();
  const first = "/first.txt";
  const second = "/second.txt";
  fixture.requestCommands({ path: first }, { path: second });
  await ask("Run both checks");
  await card.getByText(first, { exact: true }).waitFor();
  await allow.click();
  await card.getByText(second, { exact: true }).waitFor();
  const draft = "private-follow-up\n  Keep this line too.\n";
  await prompt.fill(draft);
  await checkStorage();
  assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("runvil.pendingTurn"))), [asks[0]]);

  // Observe between replay frames, before Playwright can query the final card.
  await page.addInitScript(() => {
    window.offeredCommands = new Set();
    new MutationObserver(() => {
      for (const card of document.querySelectorAll(".approval")) {
        if (card.querySelector("button:enabled")?.checkVisibility()) {
          window.offeredCommands.add(card.querySelectorAll("dd")[1].textContent);
        }
      }
    }).observe(document, { subtree: true, childList: true, attributeFilter: ["disabled", "hidden"] });
  });
  await page.reload();
  await card.getByText(second, { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => [...window.offeredCommands]), [second]);
  assert.deepEqual(await page.locator(".question .prompt-text").allTextContents(), ["Run both checks"]);
  assert.equal(await prompt.inputValue(), draft);
  assert.ok(await queue.isHidden());
  assert.deepEqual(followUps, [[asks[0], draft]]);
  assert.equal(await card.count(), 1);
  assert.equal(fixture.exchanges.length, 1);
  await page.locator(".tool-group > summary").click();
  await page.locator(".tool-group details > summary").click();
  await page.locator(".tool-group").getByText(first, { exact: true }).waitFor();
  await page.locator(".shell-result code").filter({ hasText: "seed first" }).waitFor();
  await allow.click();
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const outputs = await page.locator(".tool-group .shell-result code").allTextContents();
  assert.equal(outputs.length, 2);
  assert.match(outputs[0], /seed first/);
  assert.match(outputs[1], /seed second/);
  assert.equal(fixture.exchanges[1].messages.filter(message => message.role === "tool").length, 2);
  fixture.finish(" finished both");
  await answer.getByText("Hello finished both", { exact: true }).waitFor();
  await stop.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), draft);

  fixture.requestCommands({ path: "/canceled.txt" });
  await ask("Check once more");
  await card.getByText("/canceled.txt", { exact: true }).waitFor();
  assert.match(JSON.stringify(fixture.exchanges[2].messages), /Run both checks.*Hello finished both.*Check once more/);
  // Clearing or queuing leaves an empty composer. Only queuing keeps the text.
  for (const action of ["clear", "queue"]) {
    const text = "private-follow-up " + action;
    await prompt.fill(text);
    if (action === "clear") {
      // Drop just the clear. Rejoining must reconcile the blank composer,
      // even while the offline UI temporarily offers the prompt for retry.
      loseClear = true;
      await prompt.fill("");
      await page.getByText("Connection lost. The request may have completed.").waitFor();
      await card.getByText("/canceled.txt", { exact: true }).waitFor();
      assert.equal(await prompt.inputValue(), "");
    } else {
      await prompt.press("Control+Enter");
      await queue.getByText(text, { exact: true }).waitFor();
    }
    await checkStorage();
    await page.reload();
    await card.getByText("/canceled.txt", { exact: true }).waitFor();
    assert.equal(await prompt.inputValue(), "");
    assert.deepEqual(followUps.slice(-2), [[asks[1], text], [asks[1], ""]]);
    if (action === "queue") {
      await queue.getByText(text, { exact: true }).waitFor();
      await queue.getByText("Queue paused", { exact: true }).waitFor();
      await queue.getByRole("button", { name: "Delete queued message 1" }).click();
    }
    assert.ok(await queue.isHidden());
  }
  await stop.click();
  await page.locator("article").last().getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Check once more");
  assert.equal(await card.count(), 0);

  // Stop must keep a restored follow-up ahead of the original retry text.
  fixture.requestCommands({ path: "/interrupted.txt" });
  await ask("One last check");
  await card.getByText("/interrupted.txt", { exact: true }).waitFor();
  await prompt.fill(draft);
  await checkStorage();
  await page.reload();
  await card.getByText("/interrupted.txt", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), draft);
  assert.deepEqual(followUps.at(-1), [asks[2], draft]);
  await stop.click();
  await page.locator("article").last().getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(asks.length, 3);
  assert.equal(asks[1].thread, asks[0].thread);
  assert.notEqual(asks[1].id, asks[0].id);
  assert.deepEqual(recovered, [asks[0], asks[1], asks[1], asks[1], asks[2]]);
  assert.deepEqual(decisions, [[asks[0], 1, "once"], [asks[0], 2, "once"]]);
  assert.deepEqual(stops, [asks[1], asks[2]]);
  assert.equal(fixture.exchanges.length, 4);
  assert.deepEqual(leaks, []);
  for (const { messages } of fixture.exchanges) assert.doesNotMatch(JSON.stringify(messages), /private-follow-up/);
  await checkStorage();
  assert.equal(await page.evaluate(() => sessionStorage.getItem("runvil.pendingTurn")), null);
  await desktop.close(true);
  assert.doesNotMatch(await readFile(join(profile, "state", "drafts.json"), "utf8"), /private-follow-up/);
});

test("a reload recovers a committed reply and leaves a new draft alone", {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const final = Promise.withResolvers();
  const handshake = Promise.withResolvers();
  let restoredMs, replayedMs;
  const asks = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let restoring = false;
    client.onMessage(async frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") asks.push(command.id);
      if (command.recover?.some(item => item.restore)) {
        restoring = true;
        await handshake.promise;
      }
      server.send(frame);
    });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      if (!restoring && event.kind === "answer") return final.resolve(event.elapsedMs);
      if (restoring && event.kind === "resumed") restoredMs = event.restore?.elapsedMs;
      if (restoring && event.kind === "answer") replayedMs = event.elapsedMs;
      client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Give me the result");
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await prompt.fill("Replace this earlier text");
  fixture.finish(" **once**");
  const elapsedMs = await final.promise;
  // The app has sent the terminal frame, but this window hasn't received
  // it yet. It can still update its own composer before the reload.
  await prompt.fill("Last edit before reload");
  await page.reload();
  await prompt.fill("Written during authentication");
  handshake.resolve();
  const recovered = page.getByRole("button", { name: "Give me the result", exact: true });
  await recovered.waitFor();
  assert.equal(await prompt.inputValue(), "Written during authentication");
  await recovered.click();
  await page.locator(".answer strong").getByText("once", { exact: true }).waitFor();
  assert.ok(Number.isInteger(elapsedMs));
  assert.equal(restoredMs, elapsedMs);
  assert.equal(replayedMs, elapsedMs);
  assert.equal(await prompt.inputValue(), "Last edit before reload");
  assert.equal(await page.locator(".question").count(), 1);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("runvil.pendingTurn")), null);
  assert.equal(asks.length, 1);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
