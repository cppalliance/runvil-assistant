import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chooseModel, session } from "./desktop.mjs";

test("retry an oversized message on a larger model without losing or duplicating the draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.getByTitle("Select model").click();
  await page.getByRole("combobox", { name: "Model provider" }).selectOption("openrouter");
  const load = page.getByRole("button", { name: "Load models" });
  await load.click();
  await page.getByText(/Models unavailable/).waitFor();
  await load.click();
  for (let i = 0; i < 100 && !fixture.listings[1]; i++) await delay(30);
  assert.ok(fixture.listings[1]);
  fixture.listings[1].end(JSON.stringify({ data: [
    { id: "vendor/compact", context_length: 6144 },
    { id: "vendor/fixture", context_length: 65536 },
  ] }));
  await page.getByRole("option").filter({ hasText: "vendor/compact" }).click();

  const prompt = page.getByRole("textbox", { name: "Message" });
  const article = page.locator("article").last();
  await prompt.fill("Remember this baseline");
  await prompt.press("Enter");
  await article.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges[0].model, "vendor/compact");
  fixture.finish(" baseline");
  await article.getByText("Hello baseline", { exact: true }).waitFor();

  // Keep the file below the direct-sharing cutoff so its text counts toward the input limit.
  const contents = "First sample\n" + "Measured line\n".repeat(3000) + "Last sample";
  await page.locator("#source").setInputFiles({
    name: "data.txt", mimeType: "text/plain", buffer: Buffer.from(contents),
  });
  const file = page.locator("#selected").getByText("data.txt", { exact: true });
  await file.waitFor();
  const request = "Compare these samples with the baseline";
  await prompt.fill(request);
  await prompt.press("Enter");
  await article.getByText(/This message is estimated to exceed.*larger context/).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(await prompt.inputValue(), request);
  await file.waitFor();

  await chooseModel(page);
  await prompt.press("Enter");
  await article.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  const { model, messages } = fixture.exchanges[1];
  assert.equal(model, "vendor/fixture");
  assert.deepEqual(messages.map(m => m.role), ["user", "assistant", "user"]);
  assert.equal(messages[0].content, "Remember this baseline");
  assert.equal(messages[1].content, "Hello baseline");
  assert.deepEqual(messages[2].content.split("\n\n").slice(1), [
    request, "Attached file: data.txt\nShell path for this turn: /data.txt\n" + contents,
  ]);
  fixture.finish(" recovered");
  await article.getByText("Hello recovered", { exact: true }).waitFor();
  await desktop.close(true);
});
