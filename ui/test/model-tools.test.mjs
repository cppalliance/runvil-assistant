import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "./desktop.mjs";

test("Default turns thinking off for tools only when the model needs that override", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const previousEnv = process.env;
  let desktop;
  try {
    process.env = { ...previousEnv, OPENAI_BASE_URL: fixture.url, OPENAI_API_KEY: "sk-test-only" };
    desktop = await launch();
  } finally {
    process.env = previousEnv;
  }
  const { page } = desktop;
  const prompt = page.getByRole("textbox", { name: "Message" });
  const answer = page.locator(".answer").last();
  const ask = async (model, text) => {
    await page.getByTitle("Select model").click();
    await page.getByRole("textbox", { name: "Runvil model" }).fill(model);
    await page.getByRole("button", { name: "Use model" }).click();
    await prompt.click();
    await prompt.fill(text);
    await prompt.press("Enter");
  };

  fixture.requestCommands({ target_directory: "/" });
  await ask("openai/gpt-5.5", "Check the working directory");
  const card = page.getByRole("region", { name: "Permission requested · ListDir" });
  await card.getByText("/", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  await card.getByRole("button", { name: "Allow once" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  for (const request of fixture.exchanges) {
    assert.equal(request.path, "/v1/chat/completions");
    assert.equal(request.model, "gpt-5.5");
    assert.equal(request.reasoning_effort, "none");
    assert.equal(request.tools.filter(tool => tool.function.name === "ListDir").length, 1);
  }
  const results = fixture.exchanges[1].messages.filter(message => message.role === "tool");
  assert.equal(results.length, 1);
  assert.doesNotMatch(results[0].content, /permission denied/i);
  await page.locator(".tool-group > summary").click();
  await page.getByText("Completed · ListDir", { exact: true }).click();
  await page.locator(".shell-result code").waitFor();
  fixture.finish(" from the working directory");
  await answer.getByText("Hello from the working directory", { exact: true }).waitFor();

  await ask("openai/gpt-5.4", "Continue with the other model");
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  const next = fixture.exchanges[2];
  assert.equal(next.model, "gpt-5.4");
  assert.equal(next.reasoning_effort, undefined);
  assert.ok(next.tools.some(tool => tool.function.name === "ListDir"));
  fixture.finish(" again");
  await answer.getByText("Hello again", { exact: true }).waitFor();
  assert.equal(fixture.listings.length, 0);
  await desktop.close(true);
});
