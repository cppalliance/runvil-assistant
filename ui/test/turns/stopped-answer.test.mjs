import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("Stop retains received answer text for copying and reopening while keeping the draft and queue paused", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  let droppedStop = false;
  const stops = [], recoveries = [], followUps = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "stop") stops.push(command.key);
      if (command.kind === "rememberFollowUp") followUps.push(command);
      if (command.recover?.length) recoveries.push(...command.recover);
      server.send(frame);
    });
    server.onMessage(async frame => {
      const wire = JSON.parse(frame);
      if (wire.kind === "turn" && wire.event.kind === "stopped" && !droppedStop) {
        await page.locator("article").last().getByRole("note").waitFor();
        droppedStop = true;
        await Promise.all([client.close(), server.close()]);
      } else client.send(frame);
    });
  });
  await page.reload();
  await chooseModel(page);
  await page.locator("#prompt").fill("Keep the completed baseline");
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" baseline");
  await page.locator(".answer").last().getByText("Hello baseline", { exact: true }).waitFor();
  await page.locator("article").last().locator(".answer-actions").waitFor();
  await page.locator("#prompt").fill("Stop after enough text");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.preview(" **enough α\n```unfinished");
  const text = "Hello **enough α\n```unfinished";
  await page.locator(".answer.formatted").last().getByText("Hello **enough α", { exact: true }).waitFor();
  await page.locator(".answer .snippet").last().waitFor();
  await page.locator("#prompt").fill("Keep this queued");
  await page.locator("#prompt").press("Control+Enter");
  await page.getByRole("region", { name: "Queued messages" }).getByText("Keep this queued", { exact: true }).waitFor();
  await page.locator("#prompt").fill("Keep my separate draft");
  assert.equal(await page.locator("#prompt").inputValue(), "Keep my separate draft");
  await page.getByRole("button", { name: "Stop", exact: true }).click();

  async function inspect() {
    const article = page.locator("article").last();
    await article.getByText("Stopped", { exact: true }).waitFor();
    await article.getByRole("note").getByText(/Incomplete response.*Saved for reference/).waitFor();
    assert.equal(await article.locator(".answer").textContent(), text);
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async value => { window.stoppedCopy = value; } }, configurable: true,
    }));
    await article.getByRole("button", { name: "Copy", exact: true }).click();
    assert.equal(await page.evaluate(() => window.stoppedCopy), text);
    await article.getByRole("button", { name: "Copy turn as Markdown", exact: true }).click();
    const markdown = await page.evaluate(() => window.stoppedCopy);
    assert.match(markdown, /Hello \*\*enough α/);
    assert.match(markdown, /Saved for reference/);
    assert.match(markdown, /Stopped/);
    assert.equal(fixture.exchanges.length, 2, "copy and recovery never submit or resume work");
  }
  await inspect();
  assert.equal(droppedStop, true);
  assert.equal(stops.length, 1, "catching up to the terminal event never repeats Stop");
  assert.ok(recoveries.some(recovery => recovery.seen === 1 && recovery.restore === false));
  assert.equal(await page.locator("#prompt").inputValue(), "Keep my separate draft", JSON.stringify(followUps));
  await page.getByRole("region", { name: "Queued messages" }).getByText("Queue paused because you interrupted", { exact: true }).waitFor();
  await page.getByRole("region", { name: "Queued messages" }).getByText("Keep this queued", { exact: true }).waitFor();
  // Completed-turn follow-up drafts are currently session-only. Cold history
  // restores the public fragment without restoring or submitting queued input.
  await page.reload();
  await inspect();
  await desktop.close(true);
  desktop = await launch(); page = desktop.page;
  await page.locator("nav .chat").first().click();
  await inspect();
  await page.locator("#prompt").fill("Manual follow-up");
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  const messages = fixture.exchanges.at(-1).messages;
  assert.deepEqual(messages.map(({ role, content }) => [role, content]), [
    ["user", "Keep the completed baseline"],
    ["assistant", "Hello baseline"],
    ["user", "Workspace for this turn. No project is connected. Temporary files start empty. Temporary files from earlier turns have expired. Plugins may request permission for their operations."],
    ["user", "Manual follow-up"],
  ]);
  assert.match(JSON.stringify(messages), /Hello baseline/);
  assert.match(JSON.stringify(messages), /Manual follow-up/);
  assert.doesNotMatch(JSON.stringify(messages), /enough α|Stop after enough text|Keep this queued|Keep my separate draft/);
  fixture.finish(" continued");
  await page.locator(".answer").last().getByText("Hello continued", { exact: true }).waitFor();
  await desktop.close(true);
});

test("Stop during approval keeps its cancellation meaning without inventing an answer fragment", {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  fixture.requestCommands({ path: "/never-approved.txt" });
  await page.locator("#prompt").fill("Review before reading");
  await page.locator("#send").click();
  await page.getByRole("button", { name: "Allow once", exact: true }).waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  for (let pass = 0; pass < 2; pass++) {
    if (pass) await page.reload();
    const article = page.locator("article").last();
    await article.getByText("Stopped", { exact: true }).waitFor();
    assert.equal(await article.getByRole("note").count(), 0);
    assert.equal(await article.locator(".answer-actions").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Allow once", exact: true }).count(), 0);
    assert.equal(fixture.exchanges.length, 1);
  }
  await desktop.close(true);
});
