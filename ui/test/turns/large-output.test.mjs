import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "../desktop.mjs";

test("plugin output stays complete in activity while the model history copy is bounded", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.locator("#prompt").click();
  await page.keyboard.press("Control+Comma");
  const displaySettings = page.getByRole("dialog", { name: "Settings", exact: true });
  await displaySettings.getByRole("button", { name: "Appearance", exact: true }).click();
  await displaySettings.getByRole("checkbox", { name: "Show context usage when available" }).check();
  await page.keyboard.press("Escape");
  await displaySettings.waitFor({ state: "hidden" });
  await page.getByTitle("Select model").click();
  const load = page.getByRole("button", { name: "Refresh models" });
  await page.getByText(/Models unavailable/).waitFor();
  await load.click();
  for (let i = 0; i < 100 && !fixture.listings[1]; i++) await delay(30);
  assert.ok(fixture.listings[1]);
  fixture.listings[1].end(JSON.stringify({ data: [{ id: "vendor/fixture", context_length: 8192 }] }));
  const search = page.getByRole("combobox", { name: "Search models" });
  await page.waitForFunction(() => document.getElementById("catalog-status").hidden);
  await search.press("Enter");

  // Above the 64 KiB direct-sharing limit and within the plugin Read limit.
  const half = ("🦀".repeat(60) + "\n").repeat(150);
  const log = "Build started\n" + half + "Middle checkpoint\n" + half + "Build failed\n";
  await page.locator("#source").setInputFiles({
    name: "build.txt", mimeType: "text/plain", buffer: Buffer.from(log),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  const prompt = page.getByRole("textbox", { name: "Message" });
  const answer = page.locator(".answer").last();
  fixture.pause();
  await prompt.fill("Check this build log");
  await prompt.press("Enter");
  for (let i = 0; i < 100 && !fixture.exchanges[0]; i++) await delay(30);
  const first = fixture.exchanges[0];
  assert.ok(first);
  assert.equal(first.model, "vendor/fixture");
  assert.doesNotMatch(JSON.stringify(first.messages), /Build started|Middle checkpoint|Build failed/);

  // The fixture's standard command response reports 10k tokens, larger than this model's window.
  const calls = [{ index: 0, id: "call0", type: "function",
    function: { name: "Read", arguments: JSON.stringify({ path: "/build.txt" }) } }];
  const chunk = {
    choices: [{ index: 0, delta: { tool_calls: calls }, finish_reason: "tool_calls" }],
    usage: { prompt_tokens: 462, completion_tokens: 50, total_tokens: 512 },
  };
  first.res.end("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n");
  const card = page.getByRole("region", { name: "Permission requested · Read" });
  await card.getByText("/build.txt", { exact: true }).waitFor();
  await page.getByRole("img", { name: "Context usage: 6%", exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const { messages } = fixture.exchanges[1];
  const [request, result] = messages.slice(-2);
  assert.equal(request.tool_calls[0].id, calls[0].id);
  assert.equal(result.role, "tool");
  assert.equal(result.tool_call_id, calls[0].id);
  assert.ok(Buffer.byteLength(result.content) <= 8192);
  assert.match(result.content, /Build started.*bytes omitted.*Build failed/s);
  assert.doesNotMatch(result.content, /Middle checkpoint|\uFFFD/);
  fixture.finish(" checked");
  await answer.getByText("Hello checked", { exact: true }).waitFor();
  await page.getByText(/^Worked for /).click();
  await page.locator(".tool-group > summary").click();
  await page.getByText("Completed · Read", { exact: true }).click();
  const output = await page.locator(".shell-result code").textContent();
  assert.match(output, /Build started.*Middle checkpoint.*Build failed/s);
  assert.doesNotMatch(output, /bytes omitted|\uFFFD/);

  await prompt.fill("Summarize that result");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  const history = fixture.exchanges[2].messages;
  assert.deepEqual(history.filter(m => m.role === "tool"), [result]);
  assert.doesNotMatch(JSON.stringify(history), /Middle checkpoint/);
  assert.match(JSON.stringify(history), /Hello checked.*Summarize that result/);
  fixture.finish(" summarized");
  await answer.getByText("Hello summarized", { exact: true }).waitFor();
  await desktop.close(true);
});
