import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "./desktop.mjs";

test("keep successful calls, stop after twelve tool errors and restore tools next turn", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const steps = [];
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.step >= 12) steps.push([event.kind, event.step]);
      socket.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const answer = page.locator(".answer").last();
  const card = page.getByRole("region", { name: "Command approval" });
  const allow = card.getByRole("button", { name: "Allow once" });

  fixture.requestCommands(
    ...Array.from({ length: 11 }, () => ({ path: "relative" })),
    "printf twelfth", "printf thirteenth", { path: "relative" },
    "echo skipped-command", { path: "/skipped-file" },
  );
  await prompt.fill("Summarize the checks");
  await prompt.press("Enter");
  await card.getByText("printf twelfth", { exact: true }).waitFor();
  assert.equal(await page.getByText("Tool request blocked", { exact: true }).count(), 11);
  await allow.click();
  await card.getByText("printf thirteenth", { exact: true }).waitFor();
  await allow.click();
  await answer.getByText("Hello", { exact: true }).waitFor();

  assert.deepEqual(steps, [
    ["review", 12], ["toolStarted", 12], ["output", 12],
    ["review", 13], ["toolStarted", 13], ["output", 13],
    ["blocked", 14], ["blocked", 15],
  ]);
  assert.equal(await page.locator(".approval").count(), 0);
  const log = page.getByRole("log");
  assert.doesNotMatch(await log.textContent(), /skipped-command|skipped-file/);
  const notices = log.getByText("Tool request blocked", { exact: true });
  assert.equal(await notices.count(), 13);
  await notices.last().click();
  const skipped = "Tool limit reached. The remaining requests in this batch were skipped.";
  await log.getByText(skipped, { exact: true }).waitFor();
  const summary = fixture.exchanges[1];
  assert.deepEqual(summary.tools ?? [], []);
  const replies = summary.messages.filter(message => message.role === "tool");
  assert.deepEqual(replies.map(reply => reply.tool_call_id), Array.from({ length: 16 }, (_, i) => "call" + i));
  for (const reply of [...replies.slice(0, 11), replies[13]]) {
    assert.match(JSON.parse(reply.content).error, /absolute file path/);
  }
  assert.match(replies[11].content, /Exit code: 0.*twelfth/s);
  assert.match(replies[12].content, /Exit code: 0.*thirteenth/s);
  for (const reply of replies.slice(14)) assert.equal(JSON.parse(reply.content).error, skipped);
  fixture.finish(" summary");
  await answer.getByText("Hello summary", { exact: true }).waitFor();

  await prompt.fill("Check again");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  const next = fixture.exchanges[2];
  assert.deepEqual(next.messages.filter(message => message.role === "tool"), replies);
  assert.match(JSON.stringify(next.messages), /Hello summary.*Check again/);
  const offers = next.tools.map(tool => tool.function.name);
  assert.ok(offers.includes("Read") && offers.includes("Shell"));
  fixture.finish(" again");
  await answer.getByText("Hello again", { exact: true }).waitFor();
  await desktop.close(true);
});
