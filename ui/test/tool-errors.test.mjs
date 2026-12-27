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
  fixture.requestCommands({ path: "/source.txt", offset: 2, limit: 1 });
  await card.getByRole("button", { name: "Deny" }).click();
  await card.getByText("/source.txt", { exact: true }).waitFor();
  await card.getByText(/Offset 2 · Limit 1/).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  const prior = fixture.exchanges[1].messages;
  assert.match(JSON.stringify(prior.at(-2)), /absolute file path/);
  assert.match(JSON.stringify(prior.at(-1)), /declined this command/);
  assert.doesNotMatch(JSON.stringify(prior), /private row one|approved second row/);
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const last = fixture.exchanges[2].messages.at(-1);
  assert.match(JSON.stringify(last), /approved second row/);
  assert.doesNotMatch(JSON.stringify(last), /private row one|not selected/);
  fixture.finish(" corrected");
  await page.getByText("Hello corrected", { exact: true }).waitFor();
  await page.getByText(/Read needs an absolute file path/).waitFor();
  assert.equal(await page.getByText("Read a file", { exact: true }).count(), 1);
  assert.equal(await page.getByText("Ran a command", { exact: true }).count(), 0);
  assert.equal(await prompt.inputValue(), "");

  fixture.requestCommands(...Array.from({ length: 13 }, () => ({ path: "relative" })));
  await prompt.fill("Do not loop forever");
  await prompt.press("Enter");
  const turn = page.locator("article").last();
  await turn.getByText(/Tool limit reached/).waitFor();
  assert.equal(await turn.getByText("Tool request blocked", { exact: true }).count(), 12);
  assert.equal(await card.count(), 0);
  assert.equal(fixture.exchanges.length, 4);
  assert.equal(await prompt.inputValue(), "Do not loop forever");
  await desktop.close(true);
});
