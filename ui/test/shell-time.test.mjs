import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

test("review the effective Shell limit before approval and in history", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const card = page.getByRole("region", { name: "Command approval" });
  const allow = card.getByRole("button", { name: "Allow once" });
  fixture.requestCommands({ command: "echo invalid deadline", block_until_ms: 0 }, "pwd");
  await prompt.fill("Run with a deadline");
  await prompt.press("Enter");
  await card.getByText("pwd", { exact: true }).waitFor();
  await card.getByText(/Time limit 30 s/).waitFor();
  assert.doesNotMatch(await page.getByRole("log").innerText(), /invalid deadline/);
  await page.getByText("Tool request blocked").click();
  await page.getByText(/block_until_ms must be a positive integer/).waitFor();

  fixture.requestCommands(
    { command: "echo short", block_until_ms: 1750, working_directory: "/" },
    { command: "echo capped", block_until_ms: 90000 },
  );
  await allow.click();
  await card.getByText("echo short", { exact: true }).waitFor();
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages.at(-2)), /positive integer/);
  const detail = "Working directory / · Time limit 1750 ms";
  assert.ok((await card.innerText()).includes(detail));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../timeout.png"), scale: "css" });
  }
  await allow.click();
  await card.getByText("echo capped", { exact: true }).waitFor();
  await card.getByText(/Time limit 30 s/).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const replies = fixture.exchanges.at(-1).messages.slice(-2);
  assert.match(JSON.stringify(replies[0]), /short/);
  assert.match(JSON.stringify(replies[1]), /declined this command/);
  fixture.finish(" checked");
  await page.getByText("Hello checked", { exact: true }).waitFor();
  await page.getByText("Ran 2 commands", { exact: true }).click();
  await page.getByText("Shell · echo short", { exact: true }).click();
  await page.getByText(detail, { exact: true }).waitFor();
  await page.getByText("Declined · echo capped", { exact: true }).click();
  const declined = page.locator(".history > details[open]").filter({ hasText: "Declined · echo capped" });
  await declined.getByText("Working directory / · Time limit 30 s", { exact: true }).waitFor();

  const sentence = "Shell: the command was stopped at its time limit of 50 ms, before it finished.";
  const literal = "echo '" + sentence + "'";
  fixture.requestCommands({ command: "sleep 20", block_until_ms: 50 }, literal, "false");
  await prompt.fill("Check what actually completed");
  await prompt.press("Enter");
  const turn = page.locator("article").last();
  await card.getByText("sleep 20", { exact: true }).waitFor();
  await card.getByText(/Time limit 50 ms/).waitFor();
  await allow.click();
  await card.getByText(literal, { exact: true }).waitFor();
  await allow.click();
  await card.getByText("false", { exact: true }).waitFor();
  await allow.click();
  await turn.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const results = fixture.exchanges.at(-1).messages.slice(-3);
  assert.match(JSON.stringify(results[0]), /Check.*before retrying/);
  assert.match(JSON.stringify(results[1]), /Exit code: 0.*time limit of 50 ms/);
  assert.match(JSON.stringify(results[2]), /Exit code: 1/);
  fixture.finish(" verified");
  await turn.getByText("Hello verified", { exact: true }).waitFor();
  await turn.getByText(/^Worked for /).click();
  await turn.getByText("Shell failed · sleep 20", { exact: true }).click();
  await turn.getByText(/Check.*before retrying/).waitFor();
  await turn.getByText("Ran 2 commands", { exact: true }).click();
  await turn.getByText("Shell · " + literal, { exact: true }).click();
  await turn.getByText(sentence, { exact: true }).waitFor();
  await turn.getByText("Exit code 0", { exact: true }).waitFor();
  await turn.getByText("Shell · false", { exact: true }).click();
  await turn.getByText("Exit code 1", { exact: true }).waitFor();
  await desktop.close(true);
});
