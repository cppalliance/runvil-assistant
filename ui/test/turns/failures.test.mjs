import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

for (const [reason, recorded, guidance] of [
  ["length", "tokenLimit", "The provider reported a token limit. This reply is included in follow-ups; you can ask for a smaller continuation."],
  ["content_filter", "contentFilter", "The provider reported that content filtering interrupted this reply. This reply is included in follow-ups; review or revise your request before sending another message."],
  ["PRIVATE-UNKNOWN-ENDING", null, "This reply ended early. No specific reason is available. It is included in follow-ups; review it before sending another message."],
]) {
  test(`committed incomplete answer ${reason} retains guidance and pauses queued work across restart`, {
    skip: process.platform !== "win32", timeout: 65000,
  }, async t => {
    const { fixture, launch } = await session(t);
    let desktop = await launch(), page = desktop.page;
    const answers = [];
    page.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
      const wire = JSON.parse(String(payload));
      if (wire.kind === "turn" && wire.event.kind === "answer") answers.push(wire.event);
    }));
    await page.reload(); await chooseModel(page);
    await page.locator("#prompt").fill("Explain a small task"); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    await page.locator("#prompt").fill("Continue the reviewed task"); await page.locator("#prompt").press("Control+Enter");
    await page.locator("#prompt").fill("Keep my separate draft");
    await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Draft attachment") });
    await page.locator("#selected").getByRole("button", { name: "Open file draft.txt", exact: true }).waitFor();
    await page.locator("#prompt").evaluate(node => node.setSelectionRange(2, 7, "backward"));
    // The neutral gateway encodes provider-specific labels as Unknown(String).
    const ending = recorded === null ? { unknown: reason } : reason;
    fixture.finish(" retained incomplete text", undefined, ending);
    await page.locator(`[aria-description=${JSON.stringify(guidance)}]`).waitFor();
    assert.deepEqual(await page.locator("#prompt").evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]),
      ["Keep my separate draft", 2, 7, "backward"]);
    await page.locator("#selected").getByRole("button", { name: "Open file draft.txt", exact: true }).waitFor();
    assert.equal(answers.length, 1);
    assert.equal(answers[0].partial, true);
    assert.equal(answers[0].incompleteReason, recorded);
    await page.locator("#selected").getByRole("button", { name: "Remove attachment", exact: true }).click();

    async function inspect(draft = "") {
      const status = page.locator(`[aria-description=${JSON.stringify(guidance)}]`);
      await status.waitFor();
      assert.ok((await status.getAttribute("title")).endsWith(guidance));
      await page.locator("#follow-ups").getByText("Queue paused", { exact: true }).waitFor();
      await page.locator("#follow-ups").getByText("Continue the reviewed task", { exact: true }).waitFor();
      assert.equal(await page.locator("#prompt").inputValue(), draft);
      assert.equal(await page.getByRole("button", { name: "View answer in Files", exact: true }).count(), 0);
      assert.equal(fixture.exchanges.length, 1, "rendering and recovery cannot continue automatically");
      assert.doesNotMatch(await page.locator("body").innerText(), /PRIVATE-UNKNOWN-ENDING/);
    }
    await inspect("Keep my separate draft");
    // Existing idle-draft persistence excludes composers with queued messages.
    // The incomplete completion preserves the rich draft in the live window.
    await page.reload(); await inspect();
    await desktop.close(true);
    desktop = await launch(); page = desktop.page;
    await page.locator("nav .chat").first().click(); await inspect();
    await page.setViewportSize({ width: 620, height: 760 });
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `incomplete-${recorded ?? "unspecified"}.png`), scale: "css" });
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    assert.equal(fixture.exchanges.length, 2);
    assert.match(JSON.stringify(fixture.exchanges[1].messages), /Hello retained incomplete text/);
    assert.match(JSON.stringify(fixture.exchanges[1].messages), /Continue the reviewed task/);
    assert.doesNotMatch(JSON.stringify(fixture.exchanges[1].messages), /Keep my separate draft|Draft attachment/);
    fixture.finish(" complete");
    await page.getByRole("button", { name: "View answer in Files", exact: true }).waitFor();
    await desktop.close(true);
  });
}

test("interrupted public answer can be copied after reload and restart without entering retry context", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  let droppedFailure = false;
  const recoveries = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.recover?.length) recoveries.push(...command.recover);
      server.send(frame);
    });
    server.onMessage(async frame => {
      const wire = JSON.parse(frame);
      if (wire.kind === "turn" && wire.event.kind === "failed" && !droppedFailure) {
        // Ensure InterruptedAnswer was applied before losing only its terminal
        // frame, so reconnect must resume after the durable fragment's cursor.
        await page.locator("article").last().getByRole("note").waitFor();
        droppedFailure = true;
        await Promise.all([client.close(), server.close()]);
      } else client.send(frame);
    });
  });
  await page.reload();
  await chooseModel(page);
  await page.locator("#prompt").fill("Keep the completed exchange");
  await page.locator("#send").click();
  await page.locator("article .answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" baseline");
  await page.locator("article .answer").last().getByText("Hello baseline", { exact: true }).waitFor();
  await page.locator("article").last().locator(".answer-actions").waitFor();
  await page.locator("#prompt").fill("Interrupted request");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.locator("article .answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.preview(" **unfinished α");
  await page.locator("article .answer").last().getByText("Hello **unfinished α", { exact: true }).waitFor();
  // Neither reasoning nor incomplete tool arguments are public answer text.
  fixture.exchanges.at(-1).res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: {
    reasoning_content: "PRIVATE-REASONING-MARKER",
    tool_calls: [{ index: 0, id: "never-dispatched", type: "function",
      function: { name: "Read", arguments: '{"path":"PRIVATE-ARGUMENT-MARKER' } }],
  }, finish_reason: null }] }) + "\n\n");
  fixture.preview(" retained");
  const text = "Hello **unfinished α retained";
  await page.locator("article .answer").last().getByText(text, { exact: true }).waitFor();
  fixture.exchanges.at(-1).res.destroy();

  async function inspect() {
    const article = page.locator("article").last();
    await article.getByRole("note").getByText(/Incomplete response.*Saved for reference/).waitFor();
    const copy = article.getByRole("button", { name: "Copy", exact: true });
    await copy.waitFor();
    assert.equal(await article.locator(".answer").textContent(), text);
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async value => { window.copiedInterrupted = value; } }, configurable: true,
    }));
    await copy.click();
    assert.equal(await page.evaluate(() => window.copiedInterrupted), text);
    await article.getByRole("button", { name: "Copy turn as Markdown", exact: true }).click();
    const markdown = await page.evaluate(() => window.copiedInterrupted);
    assert.match(markdown, /Hello \*\*unfinished α/);
    assert.match(markdown, /Saved for reference/);
    assert.doesNotMatch(await page.locator("body").textContent(), /PRIVATE-REASONING|PRIVATE-ARGUMENT/);
    assert.equal(fixture.exchanges.length, 2);
  }
  await inspect();
  assert.equal(droppedFailure, true);
  assert.ok(recoveries.some(recovery => recovery.seen === 1 && recovery.restore === false));
  await page.reload();
  await inspect();
  await desktop.close(true);
  desktop = await launch(); page = desktop.page;
  await page.locator("nav .chat").first().click();
  await inspect();
  await page.locator("#prompt").fill("Retry explicitly");
  await page.locator("#send").click();
  await page.locator("article .answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  const messages = fixture.exchanges.at(-1).messages;
  assert.deepEqual(messages.map(({ role, content }) => [role, content]), [
    ["user", "Keep the completed exchange"],
    ["assistant", "Hello baseline"],
    ["user", "Workspace for this turn. No project is connected. Temporary files start empty. Temporary files from earlier turns have expired. Plugins may request permission for their operations."],
    ["user", "Retry explicitly"],
  ]);
  assert.match(JSON.stringify(messages), /Hello baseline/);
  assert.match(JSON.stringify(messages), /Retry explicitly/);
  assert.doesNotMatch(JSON.stringify(messages), /unfinished|Interrupted request|PRIVATE-REASONING|PRIVATE-ARGUMENT/);
  fixture.finish(" recovered");
  await page.locator("article .answer").last().getByText("Hello recovered", { exact: true }).waitFor();
  await desktop.close(true);
});

test("recover from provider failures with the same attachment and earlier history", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 390, height: 720 });
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const article = page.locator("article").last();
  await prompt.fill("Keep this earlier exchange");
  await prompt.press("Enter");
  await article.getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" original");
  await article.getByText("Hello original", { exact: true }).waitFor();
  await article.locator(".answer-actions").waitFor();

  await page.locator("#source").setInputFiles({
    name: "data.txt", mimeType: "text/plain", buffer: Buffer.from("saved selection"),
  });
  const attachment = page.locator("#selected").getByText("data.txt", { exact: true });
  await attachment.waitFor();
  await prompt.fill("My long request");
  async function reject(status, detail, advice) {
    const before = fixture.exchanges.length;
    fixture.fail(status, detail);
    await prompt.press("Enter");
    await article.getByText(advice).waitFor();
    assert.equal(fixture.exchanges.length, before + 1);
    assert.equal(await prompt.inputValue(), "My long request");
    await attachment.waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /sensitive test error|private|context_length_exceeded/);
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
  }
  await reject(400, "private context_length_exceeded", /This chat reached the model’s context limit.*Shorten/);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../limit.png"), scale: "css" });
  }
  await reject(403, "private credential", /provider denied access.*credentials/);
  await reject(429, "private insufficient_quota", /usage limit.*quota/);
  await prompt.fill("Shorter");
  const exchangesBeforeRecovery = fixture.exchanges.length;
  await prompt.press("Enter");
  // Core shares 429 pacing across turns; its rolling token window can delay
  // the next dispatch for 60 seconds without resubmitting the request.
  await article.getByText("Hello", { exact: true }).waitFor({ timeout: 70000 });
  assert.equal(fixture.exchanges.length, exchangesBeforeRecovery + 1);
  const messages = fixture.exchanges.at(-1).messages;
  assert.deepEqual(messages.map(({ role, content }) => [role, content]), [
    ["user", "Keep this earlier exchange"],
    ["assistant", "Hello original"],
    ["user", "Workspace for this turn. No project is connected. Temporary files contain copies of this turn's attachments. Temporary files from earlier turns have expired. Plugins may request permission for their operations."],
    ["user", "Shorter\n\n\nAttached file: data.txt\nTemporary path for this turn: /data.txt\nsaved selection"],
  ]);
  assert.doesNotMatch(JSON.stringify(messages), /My long request/);
  fixture.finish(" recovered");
  await article.getByText("Hello recovered", { exact: true }).waitFor();
  await desktop.close(true);
});

for (const approved of [false, true]) {
  test(`provider failure after ${approved ? "an allowed" : "a denied"} tool explains retry effects accurately`, {
    skip: process.platform !== "win32", timeout: 60000,
  }, async t => {
    const { fixture, launch } = await session(t);
    const desktop = await launch();
    const { page } = desktop;
    const events = [], decisions = [], asks = [];
    page.on("websocket", socket => {
      socket.on("framesent", ({ payload }) => {
        const command = JSON.parse(String(payload));
        if (command.kind === "ask") asks.push(command);
        if (command.kind === "decide") decisions.push(command);
      });
      socket.on("framereceived", ({ payload }) => {
        const wire = JSON.parse(String(payload));
        if (wire.kind === "turn") events.push(wire.event);
      });
    });
    await page.reload();
    await chooseModel(page);
    await page.locator("#source").setInputFiles({
      name: "sample.txt", mimeType: "text/plain",
      buffer: Buffer.from("APPROVED-LINE\n" + "private filler\n".repeat(6000)),
    });
    await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
    const prompt = page.getByRole("textbox", { name: "Message" });
    const request = { path: "/sample.txt", offset: 1, limit: 1 };
    fixture.requestTools(request);
    await prompt.fill("Read the first line.");
    await prompt.press("Enter");
    const card = page.getByRole("region", { name: "Permission requested · Read", exact: true });
    await card.getByText("/sample.txt", { exact: true }).waitFor();
    fixture.fail(403, "private credential");
    await card.getByRole("button", { name: approved ? "Allow once" : "Deny", exact: true }).click();
    const diagnosis = "The provider denied access. Check your credentials and model access in Runvil.";
    const warning = " Tools may already have run. Review the activity before retrying; a retry can repeat their effects.";
    const expected = diagnosis + (approved ? warning : "");
    await page.locator("article").last().getByText(expected, { exact: true }).waitFor();
    assert.equal(await prompt.inputValue(), "Read the first line.");
    assert.equal(fixture.exchanges.length, 2);
    assert.equal(asks.length, 1);
    assert.equal(decisions.length, 1);
    const output = events.find(event => event.kind === "output");
    assert.equal(output.outcome, approved ? "completed" : "declined");
    assert.equal(output.text.includes("APPROVED-LINE"), approved);
    assert.equal(events.find(event => event.kind === "failed").message, expected);
    assert.doesNotMatch(await page.locator("body").innerText(), /private credential|sensitive test error/);

    // An explicit retry is a new turn and must ask again, even after Allow once.
    fixture.requestTools(request);
    await prompt.press("Enter");
    await card.getByText("/sample.txt", { exact: true }).waitFor();
    assert.equal(asks.length, 2);
    assert.notEqual(asks[0].id, asks[1].id);
    assert.equal(decisions.length, 1);
    await card.getByRole("button", { name: "Deny", exact: true }).click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" retried");
    await page.locator(".answer").last().getByText("Hello retried", { exact: true }).waitFor();
    assert.equal(fixture.exchanges.length, 4);
    await page.reload();
    await page.getByText(expected, { exact: true }).waitFor();
    assert.equal(fixture.exchanges.length, 4, "Reload must not repeat work");
    assert.equal(decisions.length, 2);
    await desktop.close(true);
  });
}
