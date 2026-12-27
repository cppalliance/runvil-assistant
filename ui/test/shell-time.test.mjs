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
  await page.getByText(/^Ran echo short(?: in [1-9]\d*s)?$/).click();
  const expanded = page.locator(".tool-group details[open]");
  await expanded.getByText("Shell", { exact: true }).waitFor();
  await expanded.getByText(detail, { exact: true }).waitFor();
  await page.getByText("Declined echo capped", { exact: true }).click();
  const declined = page.locator(".history > details[open]").filter({ hasText: "Declined echo capped" });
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
  await turn.getByText("Command failed (sleep 20)", { exact: true }).click();
  await turn.getByText(/Check.*before retrying/).waitFor();
  await turn.getByText("Ran 2 commands", { exact: true }).click();
  const echoed = turn.locator("summary").filter({ hasText: literal });
  assert.equal((await echoed.textContent()).replace(/ in [1-9]\d*s$/, ""), "Ran " + literal);
  await echoed.click();
  await turn.getByText(sentence, { exact: true }).waitFor();
  await turn.getByText("Exit code 0", { exact: true }).waitFor();
  await turn.getByText("Command failed (false)", { exact: true }).click();
  await turn.getByText("Exit code 1", { exact: true }).waitFor();
  await desktop.close(true);
});

test("Shell history shows whole seconds only for commands that ran for at least a second", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const timed = [];
  let declined;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "output") {
        if (event.outcome === "declined") declined = event.durationMs;
        else if (Number.isSafeInteger(event.durationMs) && event.durationMs >= 0) {
          // Exercise the display threshold independently of machine speed.
          timed.push(event.step);
          frame = JSON.stringify({ ...event, durationMs: event.step === 1 ? 2321 : 999 });
        }
      }
      socket.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const commands = ["echo measured", "echo quick", "echo skipped"];
  fixture.requestCommands(...commands);
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Check command timings");
  await prompt.press("Enter");
  const card = page.getByRole("region", { name: "Command approval" });
  for (const command of commands) {
    await card.getByText(command, { exact: true }).waitFor();
    await card.getByRole("button", { name: command === "echo skipped" ? "Deny" : "Allow once" }).click();
  }
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(timed, [1, 2], "Both approved steps must report a nonnegative duration");
  assert.equal(declined, null);
  fixture.finish(" checked");
  await page.getByText("Hello checked", { exact: true }).waitFor();
  await page.getByText(/^Worked for /).click();
  await page.getByText("Ran 2 commands", { exact: true }).click();
  await page.getByText("Ran echo measured in 2s", { exact: true }).waitFor();
  await page.getByText("Ran echo quick", { exact: true }).waitFor();
  await page.getByText("Declined echo skipped", { exact: true }).waitFor();
  await desktop.close(true);
});
