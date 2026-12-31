import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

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
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      if (event.step >= 12) steps.push([event.kind, event.step]);
      socket.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const answer = page.locator(".answer").last();
  const card = page.getByRole("region", { name: "Permission requested · ListDir" });
  const allow = card.getByRole("button", { name: "Allow once" });

  fixture.requestTools(
    ...Array.from({ length: 11 }, () => ({ name: "Unavailable", args: {} })),
    { name: "ListDir", args: { target_directory: "/" } },
    { name: "ListDir", args: { target_directory: "/" } },
    { name: "Unavailable", args: {} },
    { name: "Read", args: { path: "/skipped-file" } },
    { name: "ListDir", args: { target_directory: "/skipped-folder" } },
  );
  await prompt.fill("Summarize the checks");
  await prompt.press("Enter");
  await card.getByText("/", { exact: true }).waitFor();
  assert.equal(await page.getByText("Failed · Unavailable", { exact: true }).count(), 11);
  await allow.click();
  await card.getByRole("button", { name: "Allow once" }).waitFor();
  await allow.click();
  await answer.getByText("Hello", { exact: true }).waitFor();

  assert.deepEqual(steps.filter(([kind]) => kind !== "toolProgress"), [
    ...["toolStarted", "permission", "permissionResolved", "started", "output"].map(kind => [kind, 12]),
    ...["toolStarted", "permission", "permissionResolved", "started", "output"].map(kind => [kind, 13]),
    ["toolStarted", 14], ["output", 14], ["blocked", 15],
  ]);
  assert.equal(await page.locator(".approval").count(), 0);
  const log = page.getByRole("log");
  assert.doesNotMatch(await log.textContent(), /skipped-file|skipped-folder/);
  const notices = log.getByText("Tool request blocked", { exact: true });
  assert.equal(await notices.count(), 1);
  assert.equal(await log.getByText("Failed · Unavailable", { exact: true }).count(), 12);
  await notices.last().click();
  const skipped = "Tool limit reached. The remaining requests in this batch were skipped.";
  await log.getByText(skipped, { exact: true }).waitFor();
  const summary = fixture.exchanges[1];
  assert.deepEqual(summary.tools ?? [], []);
  const replies = summary.messages.filter(message => message.role === "tool");
  assert.deepEqual(replies.map(reply => reply.tool_call_id), Array.from({ length: 16 }, (_, i) => "call" + i));
  for (const reply of [...replies.slice(0, 11), replies[13]]) {
    assert.match(JSON.parse(reply.content).error, /unavailable/);
  }
  assert.ok(replies[11].content.length > 0);
  assert.equal(replies[12].content, replies[11].content);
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
  assert.ok(offers.includes("Read") && offers.includes("ListDir"));
  fixture.finish(" again");
  await answer.getByText("Hello again", { exact: true }).waitFor();
  await desktop.close(true);
});
