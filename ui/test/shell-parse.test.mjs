import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "./desktop.mjs";

test("replay a failed Shell parse and approve only the next command", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const bad = "if true; then";
  const literal = "Shell: the shell did not finish the command: printed literally";
  // Repeating this command would leave two lines in the private workspace.
  const good = "echo '" + literal + "' >> /calls.txt && cat /calls.txt";
  fixture.requestCommands(bad, good);
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Run both checks");
  await prompt.press("Enter");
  const card = page.getByRole("region", { name: "Command approval" });
  const allow = card.getByRole("button", { name: "Allow once" });
  await card.getByText(bad, { exact: true }).waitFor();
  await allow.click();
  await card.getByText(good, { exact: true }).waitFor();

  const starts = [];
  const outputs = [];
  let resume;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "ready") resume = event.resume;
      if (event.kind === "toolStarted") starts.push(event.step);
      if (event.kind === "output") outputs.push([event.step, event.outcome]);
      socket.send(frame);
    });
  });
  await page.reload();
  await card.getByText(good, { exact: true }).waitFor();
  assert.equal(resume.approval, 2);
  assert.equal(await card.count(), 1);
  assert.equal(fixture.exchanges.length, 1);
  assert.deepEqual(outputs, [[1, "failed"]]);
  const failure = page.getByText("Command failed (" + bad + ")", { exact: true });
  await failure.waitFor();
  await allow.click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(starts, [1, 2]);
  assert.deepEqual(outputs, [[1, "failed"], [2, "completed"]]);
  assert.equal(fixture.exchanges.length, 2);
  const replies = fixture.exchanges[1].messages.filter(message => message.role === "tool");
  assert.deepEqual(replies.map(reply => reply.tool_call_id), ["call0", "call1"]);
  const error = JSON.parse(replies[0].content).error;
  assert.ok(error.startsWith("Shell could not finish this command."));
  assert.match(error, /shell syntax/iu);
  assert.doesNotMatch(error, /parse error|unexpected end of file/iu);
  assert.match(replies[1].content, /Exit code: 0/);
  assert.ok(replies[1].content.includes(literal));
  fixture.finish(" checked");
  await page.getByText("Hello checked", { exact: true }).waitFor();
  await page.getByText(/^Worked for /).click();
  await failure.click();
  await page.getByText(/^Shell could not finish this command\./).waitFor();
  await page.getByText("Ran a command", { exact: true }).click();
  await page.locator(".tool-group details > summary").click();
  assert.equal(await page.locator(".tool-group .output code").textContent(), literal + "\n");
  await page.getByText("Exit code 0", { exact: true }).waitFor();
  await desktop.close(true);
});
