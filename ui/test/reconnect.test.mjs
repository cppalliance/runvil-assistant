import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "./desktop.mjs";

test("reconnect the window without replaying prompts or approvals", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let drop;
  let attempts = 0;
  let failures = 0;
  const sent = [];
  await page.routeWebSocket("**/socket", socket => {
    attempts++;
    if (failures > 0) {
      failures--;
      return socket.close();
    }
    const server = socket.connectToServer();
    drop = () => Promise.all([socket.close(), server.close()]);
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

  fixture.requestCommands("pwd", "echo next");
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
  await prompt.press("Enter");
  await reply.getByText("Hello", { exact: true }).waitFor();
  const followup = JSON.stringify(fixture.exchanges.at(-1).messages);
  assert.match(followup, /Hello before disconnect/);
  assert.doesNotMatch(followup, /Run both tools|echo next/);

  await prompt.fill("Already typing another draft");
  failures = 3;
  await drop();
  await page.getByText("Reconnecting…", { exact: true }).waitFor();
  await page.getByText("Disconnected", { exact: true }).waitFor({ timeout: 12000 });
  assert.equal(attempts, 6);
  assert.equal(await prompt.inputValue(), "Already typing another draft");
  await page.getByRole("button", { name: "Reconnect" }).click();
  await online();
  assert.equal(attempts, 7);
  assert.deepEqual(sent, ["ask", "ask", "decide", "ask"]);
  assert.equal(await prompt.inputValue(), "Already typing another draft");
  await desktop.close(true);
});
