import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("recover a committed reply if only its final frame is lost", {
  skip: process.platform !== "win32", timeout: 50000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const asks = [];
  const requests = [];
  const dropped = new Set();
  let release;
  let hold = false;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    const held = [];
    socket.onMessage(message => {
      const data = JSON.parse(message);
      if (data.kind === "ask") asks.push({ id: data.id, thread: data.thread });
      if (data.recover?.length) requests.push(...data.recover.map(item => item.key));
      server.send(message);
    });
    server.onMessage(async message => {
      const wire = JSON.parse(message);
      const data = wire.kind === "turn" ? wire.event : wire;
      if (data.kind === "answer" && !dropped.has(data.id)) {
        dropped.add(data.id);
        await Promise.all([socket.close(), server.close()]);
      } else if (held.length || (data.kind === "ready" && hold)) {
        // Preserve ordering when holding back the handshake. A completed
        // turn now follows Ready on the same stream as an active turn.
        held.push(message);
        release = () => {
          for (const frame of held.splice(0)) socket.send(frame);
        };
      } else socket.send(message);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  const prompt = page.getByRole("textbox", { name: "Message" });
  const answer = page.locator(".answer").last();
  await chooseModel(page);
  await prompt.fill("Give me an example");
  await page.locator("#source").setInputFiles({
    name: "test.txt", mimeType: "text/plain", buffer: Buffer.from("Unique fixture data"),
  });
  await page.locator("#selected").getByText("test.txt").waitFor();
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" **recovered**", 73, "length");
  await answer.locator("strong").getByText("recovered", { exact: true }).waitFor();
  await page.getByText(/Worked for .*Incomplete/).waitFor();
  assert.equal(await prompt.inputValue(), "");
  assert.ok(await page.locator("#selected").isHidden());
  assert.equal(await page.locator(".answer-actions").count(), 1);
  assert.equal(fixture.exchanges.length, 1);
  assert.deepEqual(requests, asks);

  await prompt.fill("Continue");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const followup = JSON.stringify(fixture.exchanges.at(-1).messages);
  for (const value of ["Give me an example", "Unique fixture data", "Hello **recovered**", "Continue"]) {
    assert.equal(followup.split(value).length, 2);
  }
  hold = true;
  await prompt.fill("Wait until I choose Resume");
  await prompt.press("Control+Enter");
  const queue = page.getByRole("region", { name: "Queued messages" });
  await queue.getByText("Wait until I choose Resume").waitFor();
  fixture.finish(" second reply");
  await page.getByText("Connection lost. The request may have completed.").waitFor();
  await prompt.fill("Draft written offline");
  // Even if the user deliberately retypes the old prompt, keep the edit.
  await prompt.fill("Continue");
  await prompt.evaluate(node => node.setSelectionRange(2, 6));
  for (let i = 0; i < 100 && !release; i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(release);
  release();
  await answer.getByText("Hello second reply", { exact: true }).waitFor();
  await queue.getByText("Queue paused", { exact: true }).waitFor();
  assert.ok(await queue.getByRole("button", { name: "Resume" }).isEnabled());
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["Continue", 2, 6]);
  assert.equal(await page.locator(".answer-actions").count(), 2);
  assert.equal(await page.getByText(/Connection lost/).count(), 0);
  assert.equal(fixture.exchanges.length, 2);
  assert.deepEqual(requests, asks);
  await desktop.close(true);
});

test("editing a queued follow-up offline does not restore the running prompt after reconnect", {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let drop;
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    drop = () => Promise.all([socket.close(), server.close()]);
    socket.onMessage(async message => {
      if (JSON.parse(message).recover?.length) await hold;
      server.send(message);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const queue = page.getByRole("region", { name: "Queued messages" });
  await prompt.fill("Running prompt");
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await prompt.fill("Queued draft");
  await prompt.press("Control+Enter");
  await queue.getByText("Queued draft").waitFor();
  await drop();
  await page.getByText("Connection lost. The request may have completed.").waitFor();
  await queue.getByRole("button", { name: "Queued message actions" }).click();
  await queue.getByRole("menuitem", { name: "Edit message" }).click();
  assert.equal(await prompt.inputValue(), "Queued draft");
  release();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  assert.equal(await prompt.inputValue(), "Queued draft");
  await prompt.fill("Revised follow-up");
  await prompt.press("Control+Enter");
  await queue.getByText("Revised follow-up").waitFor();
  assert.equal(await prompt.inputValue(), "");
  fixture.finish(" finished");
  await page.locator(".answer").getByText("Hello finished", { exact: true }).waitFor();
  await queue.getByRole("button", { name: "Resume" }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
