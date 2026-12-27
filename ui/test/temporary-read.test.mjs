import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "./desktop.mjs";

test("block a temporary Read alias and review only the exact nested file", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const steps = [], decisions = [], outputs = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "decide") decisions.push([command.step, command.decision]);
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.step) steps.push([event.step, event.kind]);
      if (event.kind === "output") outputs.push([event.outcome, event.text]);
      client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text + "x".repeat(66000)) });
  await page.locator("#source").setInputFiles([
    file("source.txt", "private first\nnested result\nprivate suffix"),
    file("sibling.txt", "private sibling\n"),
  ]);
  await page.locator("#selected .on-request").nth(1).waitFor();
  const command = "mkdir /nested && cat /source.txt > /nested/note.txt";
  fixture.requestCommands({ path: "/nested/../sibling.txt", offset: 1, limit: 1 }, command);
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Copy the source to a nested folder and show only its second line.");
  await prompt.press("Enter");
  const log = page.getByRole("log");
  const shell = log.getByRole("region", { name: "Command approval" });
  await shell.getByText(command, { exact: true }).waitFor();
  await log.getByText("Tool request blocked", { exact: true }).waitFor();
  assert.deepEqual(steps, [[1, "blocked"], [2, "review"]]);
  assert.deepEqual(decisions, []);
  assert.doesNotMatch(await log.textContent(), /nested\/\.\.|private sibling|nested result/);

  const path = "/nested/note.txt";
  fixture.requestCommands({ path, offset: 2, limit: 1 });
  await shell.getByRole("button", { name: "Allow once", exact: true }).click();
  const read = log.getByRole("region", { name: "File read approval" });
  await read.getByText(path, { exact: true }).waitFor();
  await read.getByText(/In-memory files only · Offset 2 · Limit 1/).waitFor();
  assert.equal(await read.getByRole("button", { name: "Approval options" }).count(), 0);
  assert.deepEqual(decisions, [[2, "once"]]);
  assert.deepEqual(outputs, [["completed", ""]]);
  assert.equal(fixture.exchanges.length, 2);
  for (const { messages } of fixture.exchanges) {
    assert.doesNotMatch(JSON.stringify(messages), /private sibling|private first|private suffix|nested result/);
  }
  const error = JSON.parse(fixture.exchanges[1].messages.at(-2).content).error;
  assert.ok(error.includes("Use / separators without empty, . or .. segments."));
  assert.doesNotMatch(error, /sibling/);

  await read.getByRole("button", { name: "Allow once", exact: true }).click();
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const selected = "... 1 line not shown ...\nnested result\n... 1 line not shown ...";
  assert.deepEqual(outputs, [["completed", ""], ["completed", selected]]);
  assert.equal(fixture.exchanges.length, 3);
  const messages = fixture.exchanges[2].messages;
  assert.equal(messages.at(-1).content, selected);
  assert.doesNotMatch(JSON.stringify(messages), /private sibling|private first|private suffix/);
  fixture.finish(" checked");
  await log.getByText("Hello checked", { exact: true }).waitFor();
  assert.deepEqual(decisions, [[2, "once"], [3, "once"]]);
  assert.deepEqual(steps, [
    [1, "blocked"], [2, "review"], [2, "toolStarted"], [2, "output"],
    [3, "read"], [3, "toolStarted"], [3, "output"],
  ]);
  await desktop.close(true);
});
