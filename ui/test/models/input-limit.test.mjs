import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chooseModel, session } from "../desktop.mjs";

test("an oversized message skips MCP discovery and retries on a larger model with the same draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  // Point demo at the provider recorder. Even a discovery POST to /mcp
  // would add an exchange. Neither service should see the rejected turn.
  const seed = fileURLToPath(new URL("../../../target/debug/examples/mcp-fixture.exe", import.meta.url));
  execFileSync(seed, [join(profile, "vault"), new URL(fixture.url).port], { windowsHide: true });
  const desktop = await launch();
  const { page } = desktop;
  await page.getByTitle("Select model").click();
  const load = page.getByRole("button", { name: "Refresh models" });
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
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "demo", exact: true }).click();
  const selected = page.locator("#mcp-selected");
  await selected.waitFor();
  await prompt.press("Enter");
  await article.getByText(/This message is estimated to exceed.*larger context/).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  assert.ok(await selected.isHidden());
  assert.equal(await prompt.inputValue(), request);
  await file.waitFor();

  await chooseModel(page);
  await prompt.press("Enter");
  await article.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  const { model, messages } = fixture.exchanges[1];
  assert.equal(model, "vendor/fixture");
  assert.ok(fixture.exchanges[1].tools.every(tool => !tool.function.name.startsWith("mcp_")));
  assert.deepEqual(messages.map(m => m.role), ["user", "assistant", "user", "user"]);
  assert.equal(messages[0].content, "Remember this baseline");
  assert.equal(messages[1].content, "Hello baseline");
  assert.equal(messages[2].content, "Workspace for this turn. No project is connected. Temporary files contain copies of this turn's attachments. Temporary files from earlier turns have expired. Plugins may request permission for their operations.");
  assert.deepEqual(messages[3].blocks.filter(block => block.type === "text").map(block => block.text), [
    request, "\n\nAttached file: data.txt\nTemporary path for this turn: /data.txt\n" + contents,
  ]);
  fixture.finish(" recovered");
  await article.getByText("Hello recovered", { exact: true }).waitFor();
  await desktop.close(true);
});
