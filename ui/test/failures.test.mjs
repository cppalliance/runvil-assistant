import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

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
  assert.deepEqual(messages.map(m => m.role), ["user", "assistant", "user"]);
  assert.match(JSON.stringify(messages[0]), /Keep this earlier exchange/);
  assert.match(JSON.stringify(messages[1]), /Hello original/);
  assert.doesNotMatch(messages[0].content, /Workspace for this turn/);
  const [workspace] = messages[2].content.split("\n\n");
  assert.match(workspace, /^Workspace for this turn.*copies of this turn's attachments/);
  assert.doesNotMatch(workspace, /data\.txt|saved selection/);
  assert.match(JSON.stringify(messages[2]), /Shorter.*saved selection/);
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
