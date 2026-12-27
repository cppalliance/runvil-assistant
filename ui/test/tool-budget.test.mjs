import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "./desktop.mjs";

test("the twelfth tool result gets a summary without more offers, then the next turn can use tools", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const answer = page.locator(".answer").last();
  const card = page.getByRole("region", { name: "Command approval" });

  fixture.requestCommands(...Array.from({ length: 11 }, () => ({ path: "relative" })), "printf twelfth");
  await prompt.fill("Summarize the checks");
  await prompt.press("Enter");
  await card.getByText("printf twelfth", { exact: true }).waitFor();
  assert.equal(await page.getByText("Tool request blocked", { exact: true }).count(), 11);
  await card.getByRole("button", { name: "Allow once" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();

  const summary = fixture.exchanges[1];
  assert.deepEqual(summary.tools ?? [], []);
  const replies = summary.messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 12);
  for (const reply of replies.slice(0, 11)) assert.match(JSON.stringify(reply), /absolute file path/);
  assert.match(JSON.stringify(replies[11]), /Exit code: 0.*twelfth/);
  fixture.finish(" summary");
  await answer.getByText("Hello summary", { exact: true }).waitFor();

  await prompt.fill("Check again");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  const next = fixture.exchanges[2];
  assert.match(JSON.stringify(next.messages), /Hello summary.*Check again/);
  const offers = next.tools.map(tool => tool.function.name);
  assert.ok(offers.includes("Read") && offers.includes("Shell"));
  fixture.finish(" again");
  await answer.getByText("Hello again", { exact: true }).waitFor();
  await desktop.close(true);
});
