import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

test("steer a running turn, deny a tool separately and replay the instruction after a lost response", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const sent = [];
  let lost = false;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (["ask", "decide", "steer"].includes(command.kind)) sent.push(command);
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "steered" && !lost) {
        lost = true;
        return Promise.all([client.close(), server.close()]);
      }
      client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(value) { window.copied = value; } },
    });
  });
  await chooseModel(page);
  const prompt = page.locator("#prompt");
  const queue = page.locator("#follow-ups");
  const steer = queue.getByRole("button", { name: "Steer", exact: true });
  const deny = page.getByRole("button", { name: "Deny" });
  const answer = page.locator(".answer");
  fixture.announce("I can check.", "echo private");
  await prompt.fill("Describe the project");
  await prompt.press("Enter");
  await deny.waitFor();
  await prompt.fill("Keep it short");
  await prompt.press("Control+Enter");
  await prompt.fill("Separate draft");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../steer.png"), scale: "css" });
  }
  await steer.click();
  await queue.locator('li[aria-busy="true"]').waitFor();
  assert.ok(await queue.getByRole("button", { name: "Delete queued message 1" }).isDisabled());
  assert.equal(fixture.exchanges.length, 1);
  assert.ok(await deny.isVisible());
  await deny.click();
  await page.locator(".question").getByText("Keep it short").waitFor();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.ok(lost);
  assert.equal(await prompt.inputValue(), "Separate draft");
  assert.ok(await queue.isHidden());
  assert.deepEqual(sent.map(command => command.kind), ["ask", "steer", "decide"]);
  assert.deepEqual(sent[1].key, { thread: sent[0].thread, id: sent[0].id });
  assert.equal(sent[2].decision, "deny");
  assert.equal(fixture.exchanges.length, 2);
  const messages = fixture.exchanges[1].messages;
  assert.deepEqual(messages.slice(-2).map(message => message.role), ["tool", "user"]);
  assert.match(JSON.stringify(messages.at(-1)), /Keep it short/);
  assert.doesNotMatch(JSON.stringify(messages), /Separate draft/);
  fixture.finish(" concise");
  await answer.getByText("Hello concise", { exact: true }).waitFor();
  assert.equal(await page.locator("article").count(), 1);
  assert.deepEqual(await page.locator(".question").allTextContents(), ["Describe the project", "Keep it short"]);
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Copy as Markdown", exact: true }).click();
  await page.getByText("Copied conversation as Markdown", { exact: true }).waitFor();
  const markdown = await page.evaluate(() => window.copied);
  assert.match(markdown, /Describe the project.*Declined Shell.*Keep it short.*Hello concise/s);
  assert.equal(markdown.match(/Keep it short/g).length, 1);
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});

test("steering while streaming retains unsent text after a rejection or Stop", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let stale = true;
  let admitted;
  const received = new Promise(resolve => { admitted = resolve; });
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind !== "steer") return server.send(frame);
      if (stale) {
        command.key.thread = "unrelated";
        stale = false;
      }
      server.send(JSON.stringify(command));
      // The response to a subsequent command proves the first one reached
      // the server before the fixture completes the in-flight stream.
      if (command.key.thread !== "unrelated") {
        server.send(JSON.stringify({ kind: "listFolder", project: "absent", path: "/project", id: "marker" }));
      }
    });
    server.onMessage(frame => {
      if (JSON.parse(frame).id === "marker") admitted();
      else client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  await page.setViewportSize({ width: 390, height: 758 });
  const prompt = page.locator("#prompt");
  const queue = page.locator("#follow-ups");
  const steer = queue.getByRole("button", { name: "Steer", exact: true });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const add = async text => {
    await prompt.fill(text);
    await prompt.press("Control+Enter");
  };
  await prompt.fill("Draft");
  await prompt.press("Enter");
  await live();
  await add("Explain the draft");
  assert.ok(await queue.evaluate(node => node.scrollWidth <= node.clientWidth));
  await steer.click();
  await queue.getByText(/Queue paused\./).waitFor();
  assert.ok(await queue.getByText("Explain the draft").isVisible());
  assert.equal(fixture.exchanges.length, 1);
  await steer.click();
  await received;
  await queue.locator('[aria-busy="true"]').waitFor();
  fixture.finish(" draft");
  await page.locator(".question").getByText("Explain the draft").waitFor();
  await live();
  assert.equal(fixture.exchanges.length, 2);
  assert.equal(await page.locator("article").count(), 1);
  assert.match(JSON.stringify(fixture.exchanges[1].messages), /Hello draft.*Explain the draft/);
  await add("Keep me");
  await steer.click();
  await queue.locator('[aria-busy="true"]').waitFor();
  await stop.click();
  await queue.getByText("Queue paused because you interrupted").waitFor();
  assert.ok(await queue.getByText("Keep me").isVisible());
  assert.ok(await queue.getByRole("button", { name: "Delete queued message 1" }).isEnabled());
  assert.equal(await page.locator(".question").count(), 2);
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});
