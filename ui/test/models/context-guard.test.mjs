import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chooseModel, session } from "../desktop.mjs";

test("private replay stays with the original model and restores a refused follow-up", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const prompt = page.getByRole("textbox", { name: "Message" });
  const article = page.locator("article").last();
  await chooseModel(page);
  fixture.pause();
  await prompt.fill("Remember the public reply");
  await prompt.press("Enter");
  for (let i = 0; i < 100 && !fixture.exchanges[0]; i++) await delay(30);
  const first = fixture.exchanges[0];
  assert.equal(first?.model, "vendor/fixture");
  const marker = "synthetic-private-marker";
  const delta = { reasoning_content: marker };
  const chunk = { choices: [{ index: 0, delta, finish_reason: null }] };
  first.res.write("data: " + JSON.stringify(chunk) + "\n\n");
  fixture.finish("Public reply");
  await article.getByText("Public reply", { exact: true }).waitFor();

  await page.getByTitle("Select model").click();
  await page.locator("#model").fill("openrouter/vendor/swift");
  await page.locator("#model").press("Enter");
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/swift");
  const draft = "Continue the earlier exchange";
  await prompt.fill(draft);
  await prompt.press("Enter");
  await article.getByText(/Switch back to the previous model or start a new chat/).waitFor();
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(fixture.exchanges.length, 1);

  await chooseModel(page);
  assert.equal(await prompt.inputValue(), draft);
  await prompt.press("Enter");
  await article.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  const retry = fixture.exchanges[1];
  assert.equal(retry.model, first.model);
  assert.deepEqual(retry.messages.map(message => message.role), ["user", "assistant", "user"]);
  assert.equal(retry.messages[1].content, "Public reply");
  assert.equal(retry.messages[1].reasoning_content, marker);
  assert.equal(retry.messages[2].content.split(draft).length, 2);
  fixture.finish(" again");
  await article.getByText("Hello again", { exact: true }).waitFor();
  assert.equal(await page.getByText(marker).count(), 0);
  await desktop.close(true);
});
