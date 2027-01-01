import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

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
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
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
  fixture.announce("I can check.", { path: "/private.txt" });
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
  assert.match(markdown, /Describe the project.*Declined `Read`.*Keep it short.*Hello concise/s);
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
    let rejected;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind !== "steer") return server.send(frame);
      if (stale) {
        rejected = { key: { ...command.key }, request: command.request };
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
      const event = JSON.parse(frame);
      if (event.kind === "steerRejected" && rejected && event.request === rejected.request
          && event.key.thread === "unrelated" && event.key.id === rejected.key.id) {
        // Keep Rust's real rejection, addressed to the request this fixture
        // intercepted. An unrelated chat's rejection must remain ignorable.
        event.key = rejected.key;
        rejected = undefined;
        frame = JSON.stringify(event);
      }
      if (event.id === "marker") admitted();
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
  const reference = queue.locator(".idle-draft");
  await reference.getByText("Explain the draft", { exact: true }).waitFor();
  assert.ok(await steer.isHidden(), "A rejection is not positive consumption evidence");
  assert.ok(await reference.getByRole("button", { name: "Dismiss saved queued reference", exact: true }).isDisabled());
  assert.equal(fixture.exchanges.length, 1);
  await prompt.fill("Newer draft remains mine");
  fixture.finish(" rejected");
  await page.locator(".answer-actions").last().waitFor();
  assert.equal(await prompt.inputValue(), "Newer draft remains mine");
  assert.ok(await queue.getByRole("button", { name: "Resume", exact: true }).isDisabled());
  await reference.getByRole("button", { name: "Dismiss saved queued reference", exact: true }).click();
  assert.equal(await prompt.inputValue(), "Newer draft remains mine");
  await prompt.press("Enter"); await live();
  await add("Explain the draft");
  await steer.click();
  await received;
  await queue.locator('[aria-busy="true"]').waitFor();
  fixture.finish(" draft");
  await page.locator(".question").getByText("Explain the draft").waitFor();
  await live();
  assert.equal(fixture.exchanges.length, 3);
  assert.equal(await page.locator("article").count(), 2);
  assert.match(JSON.stringify(fixture.exchanges[2].messages), /Hello draft.*Explain the draft/);
  await add("Keep me");
  await steer.click();
  await queue.locator('[aria-busy="true"]').waitFor();
  await stop.click();
  await queue.getByText("Queue paused because you interrupted").waitFor();
  assert.ok(await queue.locator("li").getByText("Keep me", { exact: true }).isVisible());
  await queue.locator(".idle-draft").getByText("Keep me", { exact: true }).waitFor();
  assert.ok(await queue.getByRole("button", { name: "Delete queued message 1" }).isEnabled());
  assert.equal(await page.locator(".question").count(), 3);
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});

for (const [scenario, lost] of [
  ["a lost provider failure", "failed"],
  ["an offline edit before steering replay and Stop", "steered"],
  ["Stop with a retry over 64 KiB", null],
]) {
  test("keep accepted steering after " + scenario, {
    skip: process.platform !== "win32", timeout: 48000,
  }, async t => {
    const { fixture, launch } = await session(t);
    const desktop = await launch();
    const { page } = desktop;
    const sent = [];
    const reconnect = Promise.withResolvers();
    const release = Promise.withResolvers();
    let dropped = false;
    await page.routeWebSocket("**/socket", client => {
      const server = client.connectToServer();
      let closed = false;
      client.onMessage(async frame => {
        const command = JSON.parse(frame);
        if (command.recover?.length) {
          reconnect.resolve();
          await release.promise;
        }
        if (["ask", "decide", "steer"].includes(command.kind)) sent.push(command);
        server.send(frame);
      });
      server.onMessage(frame => {
        if (closed) return;
        const wire = JSON.parse(frame);
        if (!dropped && (wire.kind === "turn" ? wire.event.kind : wire.kind) === lost) {
          closed = dropped = true;
          return Promise.all([client.close(), server.close()]);
        }
        client.send(frame);
      });
    });
    await page.reload();
    await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
    await chooseModel(page);
    const prompt = page.locator("#prompt");
    const queue = page.locator("#follow-ups");
    const article = page.locator("article").last();
    const original = "Inspect /note.txt";
    const correction = lost ? "Do not read it.\nExplain redaction instead." : "é".repeat(32768);
    const retry = original + "\n\n" + correction;
    const edit = "A different follow-up";
    fixture.requestCommands({ path: "/note.txt" });
    await prompt.fill(original);
    await prompt.press("Enter");
    const deny = article.getByRole("button", { name: "Deny" });
    await deny.waitFor();
    await prompt.fill(correction);
    await prompt.press("Control+Enter");
    await queue.getByRole("button", { name: "Steer", exact: true }).click();
    await queue.locator('[aria-busy="true"]').waitFor();
    if (lost === "failed") fixture.fail(403);
    await deny.click();

    if (lost) {
      await reconnect.promise;
      try {
        // The temporary retry already contains all confirmations seen so far.
        assert.equal(await prompt.inputValue(), lost === "failed" ? retry : original);
        if (lost === "steered") await prompt.fill(edit);
      } finally {
        release.resolve();
      }
    }
    if (lost === "failed") {
      await article.getByText(/provider denied access/).waitFor();
    } else {
      await article.locator(".answer").getByText("Hello", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Stop", exact: true }).click();
      await article.getByText("Stopped", { exact: true }).waitFor();
    }
    assert.equal(await prompt.inputValue(), lost === "steered" ? edit : retry);
    assert.ok(await queue.isHidden());
    assert.deepEqual(await article.locator(".question").allTextContents(), [original, correction]);
    assert.deepEqual(sent.map(command => command.kind), ["ask", "steer", "decide"]);
    assert.equal(sent[2].decision, "deny");
    assert.equal(fixture.exchanges.length, 2);
    assert.equal(fixture.exchanges[1].messages.at(-1).content, correction);

    if (lost === "failed") {
      await prompt.press("Enter");
      await article.getByText("Hello", { exact: true }).waitFor();
      assert.equal(fixture.exchanges.length, 3);
      const history = fixture.exchanges[2].messages.map(({ role, content }) => ({ role, content }));
      const workspace = fixture.exchanges[0].messages[0];
      assert.match(workspace.content, /^Workspace for this turn\./);
      assert.deepEqual(history, [{ role: "user", content: workspace.content }, { role: "user", content: retry }]);
      assert.equal(sent.length, 4);
      assert.equal(sent[3].prompt, retry);
      fixture.finish(" recovered");
      await article.getByText("Hello recovered", { exact: true }).waitFor();
    } else if (!lost) {
      await prompt.press("Enter");
      assert.equal(await prompt.evaluate(node => node.validationMessage), "Shorten your message to 64 KB or less.");
      assert.equal(await prompt.inputValue(), retry);
      assert.equal(sent.length, 3);
    }
    await desktop.close(true);
  });
}
