import { test } from "node:test";
import assert from "node:assert/strict";
import { session } from "../desktop.mjs";

test("a withdrawn reasoning effort allows Stop but blocks Resume until Default is selected", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const asks = [];
  let drop;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    const levels = drop ? ["low"] : ["high"];
    drop = () => Promise.all([socket.close(), server.close()]);
    socket.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") asks.push([command.prompt, command.effort]);
      if (command.kind === "askQueued") asks.push([command.input.prompt, command.input.effort]);
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "levels") event.levels = levels;
      socket.send(JSON.stringify(event));
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await page.getByTitle("Select model").click();
  const model = page.getByRole("textbox", { name: "Runvil model" });
  await model.fill("openrouter/openai/gpt-5.4-mini");
  await model.press("Enter");
  const picker = page.getByRole("combobox", { name: "Reasoning effort" });
  await picker.selectOption("high");
  const prompt = page.getByRole("textbox", { name: "Message" });
  const queue = page.getByRole("region", { name: "Queued messages" });
  const resume = queue.getByRole("button", { name: "Resume" });
  const answer = page.locator(".answer").last();
  await prompt.click();
  await prompt.fill("First question");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  await prompt.fill("Queued follow-up");
  await prompt.press("Control+Enter");
  await queue.getByText("Queued follow-up").waitFor();
  await prompt.fill("Keep this draft");

  await drop();
  await picker.locator("option[value=low]").waitFor({ state: "attached" });
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await queue.getByText("Queue paused because you interrupted").waitFor();
  const hint = page.getByText("Choose an available reasoning effort or Default.", { exact: true });
  await hint.waitFor();
  assert.equal(await picker.inputValue(), "high");
  assert.ok(await resume.isDisabled());
  assert.ok(await queue.getByText("Queued follow-up").isVisible());
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.equal(asks.length, 1);

  await picker.selectOption("");
  await hint.waitFor({ state: "hidden" });
  await resume.click();
  await page.locator(".question").getByText("Queued follow-up").waitFor();
  await answer.getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done");
  await answer.getByText("Hello done").waitFor();
  assert.deepEqual(asks, [["First question", "high"], ["Queued follow-up", null]]);
  assert.deepEqual(fixture.exchanges.map(request => request.reasoning?.effort), ["high", undefined]);
  assert.ok(await queue.isHidden());
  assert.equal(await prompt.inputValue(), "Keep this draft");
  await desktop.close(true);
});
