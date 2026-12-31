import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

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
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [project], items: [draft], selected: 0,
  })));

  const desktop = await launch();
  const { page } = desktop;
  const steps = [], decisions = [], outputs = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    server.onMessage(frame => {
      const envelope = JSON.parse(frame);
      const event = envelope.kind === "turn" ? envelope.event : envelope;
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
  const card = log.getByRole("region", { name: "Permission requested · Read" });
  const allow = card.getByRole("button", { name: "Allow once" });
  await card.getByText("All remaining", { exact: true }).waitFor();
  assert.equal(await card.locator("dd").nth(1).textContent(), path);
  assert.equal(fixture.exchanges.length, 1);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /orchid-427|private-suffix/);

  fixture.requestCommands({ path, offset: 1, limit: 1 });
  await allow.click();
  await card.locator("dd").last().getByText("1", { exact: true }).waitFor();
  assert.equal(await card.locator("dd").nth(1).textContent(), path);
  const failure = outputs[0][1];
  assert.match(failure, /too large|over the limit/i);
  assert.deepEqual(decisions, [[1, "once"]]);
  assert.deepEqual(outputs, [["completed", failure]]);
  assert.equal(fixture.exchanges.length, 2);
  const retry = fixture.exchanges[1].messages;
  assert.equal(retry.at(-1).role, "tool");
  assert.equal(retry.at(-1).content, failure);
  assert.doesNotMatch(JSON.stringify(retry), /orchid-427|private-suffix/);
  assert.doesNotMatch(await log.textContent(), /orchid-427|private-suffix/);

  await allow.click();
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const selected = outputs[1][1];
  assert.match(selected, /orchid-427 at dawn/);
  assert.deepEqual(outputs.map(([outcome]) => outcome), ["completed", "completed"]);
  const messages = fixture.exchanges[2].messages;
  const replies = messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 2);
  assert.deepEqual(replies[0], retry.at(-1));
  assert.equal(replies[1].content, selected);
  assert.doesNotMatch(JSON.stringify(messages), /private-suffix/);
  fixture.finish(" recovered");
  await log.getByText("Hello recovered", { exact: true }).waitFor();
  await log.getByText(/^Worked for /).click();
  await log.locator(".tool-group > summary").click();
  const results = log.getByText("Completed · Read", { exact: true });
  await results.first().click();
  await log.getByText(failure, { exact: true }).waitFor();
  await results.last().click();
  assert.equal(await log.locator(".tool-group .shell-result code").last().textContent(), selected);
  assert.deepEqual(decisions, [[1, "once"], [2, "once"]]);
  assert.deepEqual(steps.filter(([, kind]) => kind !== "toolProgress"), [1, 2].flatMap(step =>
    ["toolStarted", "permission", "permissionResolved", "started", "output"].map(kind => [step, kind])));
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});
