import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 60000 };
async function capture(page, commands, resumed = () => {}) {
  let drop;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    drop = () => Promise.all([client.close(), server.close()]);
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (["ask", "askQueued", "stop", "decide", "steer"].includes(command.kind)) commands.push(command);
      server.send(frame);
    });
    server.onMessage(frame => {
      if (JSON.parse(frame).kind === "resumed") resumed();
      client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  return () => drop();
}
const requests = commands => commands.filter(command => command.kind === "ask" || command.kind === "askQueued");

test("Pause queue lets streaming finish and waits for explicit Resume without changing the draft", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), page = desktop.page, commands = [];
  await capture(page, commands);
  await chooseModel(page);
  const prompt = page.locator("#prompt"), queue = page.locator("#follow-ups");
  const pause = queue.getByRole("button", { name: "Pause queue", exact: true });
  const resume = queue.getByRole("button", { name: "Resume", exact: true });
  await prompt.fill("First response"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  for (const text of ["Second response", "Third response"]) {
    await prompt.fill(text); await prompt.press("Control+Enter");
  }
  await prompt.fill("Newer draft stays");
  await prompt.evaluate(node => node.setSelectionRange(2, 8));
  await pause.focus(); await page.keyboard.down("Enter");
  await queue.getByText("Queue paused", { exact: true }).waitFor();
  assert.ok(await pause.isHidden());
  assert.ok(await resume.isDisabled());
  assert.deepEqual(commands.map(command => command.kind), ["ask"]);
  fixture.finish(" first");
  await page.locator(".answer-actions").last().waitFor();
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(requests(commands).length, 1);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Newer draft stays", 2, 8]);
  await page.setViewportSize({ width: 620, height: 760 });
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "queue-paused-narrow.png"), scale: "css" });
  await resume.click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(requests(commands).length, 2);
  assert.equal(requests(commands)[1].input.prompt, "Second response");
  await pause.click(); fixture.finish(" second");
  await page.locator(".answer").last().getByText("Hello second", { exact: true }).waitFor();
  assert.equal(requests(commands).length, 2);
  await resume.click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(requests(commands)[2].input.prompt, "Third response");
  fixture.finish(" third");
  await page.locator(".answer").last().getByText("Hello third", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Newer draft stays");
  assert.equal(commands.filter(command => command.kind === "stop" || command.kind === "decide").length, 0);
  await desktop.close(true);
});

test("pausing waiting messages leaves approval intact across reconnect and a failed Resume stays conservative", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), page = desktop.page, commands = [];
  const rejoined = Promise.withResolvers();
  const drop = await capture(page, commands, () => rejoined.resolve());
  await chooseModel(page);
  const prompt = page.locator("#prompt"), queue = page.locator("#follow-ups");
  const resume = queue.getByRole("button", { name: "Resume", exact: true });
  fixture.announce("Review before reading.", { path: "/private.txt" });
  await prompt.fill("Review a file"); await page.locator("#send").click();
  const deny = page.getByRole("button", { name: "Deny", exact: true });
  await deny.waitFor();
  for (const text of ["Wait for my review", "Keep this after a failure"]) {
    await prompt.fill(text); await prompt.press("Control+Enter");
  }
  await prompt.fill("Independent draft");
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  assert.ok(await deny.isEnabled());
  assert.deepEqual(commands.map(command => command.kind), ["ask"]);
  await drop(); await rejoined.promise;
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  assert.ok(await deny.isEnabled());
  assert.ok(await resume.isDisabled());
  assert.equal(await queue.getByRole("listitem").count(), 2);
  assert.deepEqual(commands.map(command => command.kind), ["ask"]);
  await deny.click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" denied");
  await page.locator(".answer").last().getByText("Hello denied", { exact: true }).waitFor();
  assert.equal(requests(commands).length, 1);
  assert.equal(commands.filter(command => command.kind === "decide").length, 1);
  assert.equal(commands.find(command => command.kind === "decide").decision, "deny");
  fixture.fail(403, "private credential");
  await resume.click();
  await page.getByText(/provider denied access/).waitFor();
  assert.equal(requests(commands).length, 2);
  assert.equal(await queue.getByRole("listitem").count(), 1);
  await queue.getByText("Queue paused", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Independent draft");
  assert.equal(commands.filter(command => command.kind === "stop").length, 0);
  const reference = queue.locator(".idle-draft");
  await reference.getByText("Wait for my review", { exact: true }).waitFor();
  assert.ok(await resume.isDisabled(), "Failed alone does not confirm a queued input was admitted");
  assert.ok(await reference.getByRole("button", { name: "Use as new message", exact: true }).isDisabled());
  await reference.getByRole("button", { name: "Dismiss saved queued reference", exact: true }).click();
  assert.equal(await prompt.inputValue(), "Independent draft");
  await resume.click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(requests(commands)[2].input.prompt, "Keep this after a failure");
  fixture.finish(" resumed");
  await page.locator(".answer").last().getByText("Hello resumed", { exact: true }).waitFor();
  await desktop.close(true);
});
