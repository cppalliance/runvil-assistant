import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session } from "./desktop.mjs";

test("a failed whole-file Read needs fresh approval to recover one line", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "demo", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  const first = "orchid-427 at dawn";
  const large = Buffer.alloc(16 * 1024 * 1024 + 1, "private-suffix ");
  large.write(first + "\n");
  await writeFile(join(project.path, "large.log"), large);
  const draft = { text: "Check the log", project: project.id, model: "openrouter/vendor/fixture" };
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    projects: [project], items: [draft], selected: 0,
  }));

  const desktop = await launch();
  const { page } = desktop;
  const steps = [], decisions = [], outputs = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.step) steps.push([event.step, event.kind]);
      if (event.kind === "output") outputs.push([event.outcome, event.text]);
      client.send(frame);
    });
    client.onMessage(frame => {
      const message = JSON.parse(frame);
      if (message.kind === "decide") decisions.push([message.step, message.decision]);
      server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  const path = "/project/large.log";
  fixture.requestCommands({ path });
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.click();
  await prompt.press("Enter");
  const log = page.getByRole("log");
  const card = log.getByRole("region", { name: "File read approval" });
  const allow = card.getByRole("button", { name: "Allow once" });
  await card.getByText(/Project Runvil · Read-only · Whole file/).waitFor();
  assert.equal(await card.locator("pre code").textContent(), path);
  assert.equal(fixture.exchanges.length, 1);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /orchid-427|private-suffix/);

  fixture.requestCommands({ path, offset: 1, limit: 1 });
  await allow.click();
  await card.getByText(/Project Runvil · Read-only · Offset 1 · Limit 1/).waitFor();
  assert.equal(await card.locator("pre code").textContent(), path);
  const failure = "This file is too large to read in full. For text files, use offset and limit to select fewer lines.";
  assert.deepEqual(decisions, [[1, "once"]]);
  assert.deepEqual(outputs, [["failed", failure]]);
  assert.equal(fixture.exchanges.length, 2);
  const retry = fixture.exchanges[1].messages;
  assert.equal(retry.at(-1).role, "tool");
  assert.deepEqual(JSON.parse(retry.at(-1).content), { error: failure });
  assert.doesNotMatch(JSON.stringify(retry), /orchid-427|private-suffix/);
  assert.doesNotMatch(await log.textContent(), /orchid-427|private-suffix/);

  await allow.click();
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const selected = first + "\n... 1 line not shown ...";
  assert.deepEqual(outputs, [["failed", failure], ["completed", selected]]);
  const messages = fixture.exchanges[2].messages;
  const replies = messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 2);
  assert.deepEqual(replies[0], retry.at(-1));
  assert.equal(replies[1].content, selected);
  assert.doesNotMatch(JSON.stringify(messages), /private-suffix/);
  fixture.finish(" recovered");
  await log.getByText("Hello recovered", { exact: true }).waitFor();
  await log.getByText(/^Worked for /).click();
  await log.getByText("Read failed · " + path, { exact: true }).click();
  await log.getByText(failure, { exact: true }).waitFor();
  await log.getByText("Read a file", { exact: true }).click();
  await log.getByText("Read · " + path, { exact: true }).press("Enter");
  assert.equal(await log.locator(".tool-group .output code").textContent(), selected);
  assert.deepEqual(decisions, [[1, "once"], [2, "once"]]);
  assert.deepEqual(steps, [1, 2].flatMap(step => [[step, "read"], [step, "toolStarted"], [step, "output"]]));
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});
