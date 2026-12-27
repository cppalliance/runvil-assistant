import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "./desktop.mjs";

test("a small model receives a bounded Shell result while the user can inspect the whole log", {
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
  fixture.listings[1].end(JSON.stringify({ data: [{ id: "vendor/fixture", context_length: 8192 }] }));
  const search = page.getByRole("combobox", { name: "Search models" });
  await search.waitFor();
  await search.press("Enter");

  // Above the 64 KiB direct-sharing limit but below Bashkit's 20,000-character cap.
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
  const command = "cat /build.txt; false";
  const call = {
    index: 0, id: "call0", type: "function",
    function: { name: "Shell", arguments: JSON.stringify({ command }) },
  };
  const chunk = {
    choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: "tool_calls" }],
    usage: { prompt_tokens: 462, completion_tokens: 50, total_tokens: 512 },
  };
  first.res.end("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n");
  const card = page.getByRole("region", { name: "Command approval" });
  await card.getByText(command, { exact: true }).waitFor();
  await page.getByRole("img", { name: "Context usage: 6%", exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const { messages } = fixture.exchanges[1];
  const [request, result] = messages.slice(-2);
  assert.equal(request.tool_calls[0].id, call.id);
  assert.equal(result.role, "tool");
  assert.equal(result.tool_call_id, call.id);
  assert.ok(Buffer.byteLength(result.content) <= 8192);
  assert.match(result.content, /Exit code: 1.*Build started.*bytes omitted.*Build failed/s);
  assert.doesNotMatch(JSON.stringify(messages), /Middle checkpoint|\uFFFD/);
  fixture.finish(" checked");
  await answer.getByText("Hello checked", { exact: true }).waitFor();

  await page.getByText(/^Worked for /).click();
  await page.getByText("Ran a command", { exact: true }).click();
  await page.getByText("Command failed (cat /build.txt; false)", { exact: true }).click();
  await page.getByText("Exit code 1", { exact: true }).waitFor();
  assert.equal(await page.locator(".output pre:visible").textContent(), log);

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
