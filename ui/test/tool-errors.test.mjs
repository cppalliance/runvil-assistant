import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "./desktop.mjs";

test("an invalid path gets a correction and only a reviewed request can run", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const card = page.locator(".approval");
  await page.locator("#source").setInputFiles({
    name: "report\u202e.txt", mimeType: "text/plain", buffer: Buffer.from("never shared"),
  });
  await page.getByText(/Choose a file without control/).waitFor();
  assert.equal(fixture.exchanges.length, 0);
  await page.locator("#selected").getByRole("button", { name: "Dismiss" }).click();
  await page.locator("#source").setInputFiles({
    name: "source.txt", mimeType: "text/plain",
    buffer: Buffer.from("private row one\napproved second row\n" + "not selected\n".repeat(5200)),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  fixture.requestCommands({ path: "bad-private-relative-path", offset: 2, limit: 1 }, "pwd");
  await prompt.fill("Read just the second line.");
  await prompt.press("Enter");
  const blocked = page.getByText("Tool request blocked", { exact: true });
  await blocked.waitFor();
  await card.getByText("pwd", { exact: true }).waitFor();
  await blocked.click();
  await page.getByText(/Read needs an absolute file path/).waitFor();
  assert.doesNotMatch(await page.getByRole("log").innerText(), /bad-private-relative-path/);
  assert.equal(await card.count(), 1);
  fixture.requestCommands(
    { path: "/source.txt", limit: 0 },
    { path: "/source.txt", lines: 2 },
    { path: "/source.txt", offset: 2, limit: 1 },
  );
  await card.getByRole("button", { name: "Deny" }).click();
  await card.getByText("/source.txt", { exact: true }).waitFor();
  await card.getByText(/Offset 2 · Limit 1/).waitFor();
  assert.equal(await blocked.count(), 3);
  assert.equal(fixture.exchanges.length, 2);
  const prior = fixture.exchanges[1].messages;
  assert.match(JSON.stringify(prior.at(-2)), /absolute file path/);
  assert.match(JSON.stringify(prior.at(-1)), /declined this command/);
  assert.doesNotMatch(JSON.stringify(prior), /private row one|approved second row/);
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const last = fixture.exchanges[2].messages.at(-1);
  for (const reply of fixture.exchanges[2].messages.slice(-3, -1)) {
    assert.match(JSON.stringify(reply), /positive integer/);
    assert.doesNotMatch(JSON.stringify(reply), /private row one|approved second row/);
  }
  assert.match(JSON.stringify(last), /approved second row/);
  assert.doesNotMatch(JSON.stringify(last), /private row one|not selected/);
  fixture.finish(" corrected");
  await page.getByText("Hello corrected", { exact: true }).waitFor();
  await page.getByText(/Read needs an absolute file path/).first().waitFor();
  assert.equal(await page.getByText("Read a file", { exact: true }).count(), 1);
  assert.equal(await page.getByText("Ran a command", { exact: true }).count(), 0);
  assert.equal(await prompt.inputValue(), "");

  fixture.requestCommands("echo \u202eprivate-control", { path: "/hidden\u2067.txt" }, "pwd\n\techo clear");
  await prompt.fill("Check the working directory");
  await prompt.press("Enter");
  const review = page.locator("article").last();
  await card.getByText("pwd echo clear", { exact: true }).waitFor();
  assert.equal(await review.getByText("Tool request blocked", { exact: true }).count(), 2);
  assert.doesNotMatch(await review.textContent(), /private-control|hidden\u2067/);
  await review.getByText("Tool request blocked", { exact: true }).first().click();
  await review.getByText(/Shell needs a command/).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await review.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const replies = fixture.exchanges.at(-1).messages.slice(-3);
  assert.match(JSON.stringify(replies[0]), /text direction/);
  assert.match(JSON.stringify(replies[1]), /text direction/);
  assert.match(JSON.stringify(replies[2]), /clear/);
  fixture.finish(" checked");
  await review.getByText("Hello checked", { exact: true }).waitFor();

  fixture.requestCommands(...Array.from({ length: 13 }, () => ({ path: "relative" })));
  await prompt.fill("Do not loop forever");
  await prompt.press("Enter");
  const turn = page.locator("article").last();
  await turn.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const notices = turn.getByText("Tool request blocked", { exact: true });
  assert.equal(await notices.count(), 13);
  await notices.last().click();
  const skipped = "Tool limit reached. The remaining requests in this batch were skipped.";
  await turn.getByText(skipped, { exact: true }).waitFor();
  assert.equal(await card.count(), 0);
  assert.equal(fixture.exchanges.length, 7);
  const summary = fixture.exchanges.at(-1);
  assert.deepEqual(summary.tools ?? [], []);
  const batch = summary.messages.slice(-13);
  for (const reply of batch.slice(0, 12)) assert.match(JSON.parse(reply.content).error, /absolute file path/);
  assert.equal(batch[12].tool_call_id, "call12");
  assert.equal(JSON.parse(batch[12].content).error, skipped);
  fixture.finish(" done");
  await turn.getByText("Hello done", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "");
  await desktop.close(true);
});
