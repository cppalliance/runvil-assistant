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
