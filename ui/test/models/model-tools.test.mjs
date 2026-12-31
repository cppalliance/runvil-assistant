import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "../desktop.mjs";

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

test("Plugins None preserves Default on clean history and retains compatibility for completed tool history", {
  skip: process.platform !== "win32", timeout: 65000,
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
  const { page } = desktop, commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload();
  await page.getByTitle("Select model").click();
  await page.getByRole("textbox", { name: "Runvil model" }).fill("openai/gpt-5.5");
  await page.getByRole("button", { name: "Use model" }).click();
  const prompt = page.getByRole("textbox", { name: "Message" });
  const plugins = page.getByRole("dialog", { name: "Plugins for this chat" });
  const choosePlugins = async label => {
    await page.getByRole("button", { name: "Plugins", exact: true }).click();
    await plugins.getByRole("button", { name: label, exact: true }).click();
    if (label === "None") assert.equal(await plugins.getByRole("checkbox", { checked: true }).count(), 0);
    await page.keyboard.press("Escape");
    await plugins.waitFor({ state: "hidden" });
  };
  const ask = async text => { await prompt.fill(text); await prompt.press("Enter"); };
  const turn = index => page.locator("article").nth(index);
  const finish = async (index, suffix) => {
    fixture.finish(suffix);
    await turn(index).locator(".answer").getByText("Hello" + suffix, { exact: true }).waitFor();
    await turn(index).locator(".answer-actions").waitFor();
  };

  await choosePlugins("None");
  await ask("Start without tools");
  await turn(0).locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  const clean = fixture.exchanges[0];
  assert.equal(clean.path, "/v1/chat/completions");
  assert.equal(clean.model, "gpt-5.5");
  assert.equal(clean.tools?.length ?? 0, 0);
  assert.equal(clean.reasoning_effort, undefined);
  assert.equal(clean.messages.some(message => message.role === "tool" || message.tool_calls?.length), false);
  const first = commands.find(command => command.kind === "ask");
  assert.deepEqual(first.plugins, []);
  assert.equal(first.effort, null, "Default remains an omitted reasoning override");
  await finish(0, " without tools");

  await choosePlugins("All installed");
  fixture.requestCommands({ target_directory: "/" });
  await ask("List the working directory");
  const approval = page.getByRole("region", { name: "Permission requested · ListDir" });
  await approval.getByText("/", { exact: true }).waitFor();
  await approval.getByRole("button", { name: "Allow once", exact: true }).click();
  await turn(1).locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  for (const request of fixture.exchanges.slice(1)) {
    assert.equal(request.reasoning_effort, "none");
    assert.ok(request.tools.some(tool => tool.function.name === "ListDir"));
  }
  const completed = fixture.exchanges[2].messages.filter(message => message.role === "tool");
  assert.equal(completed.length, 1);
  assert.doesNotMatch(completed[0].content, /permission denied/i);
  await finish(1, " after the directory listing");

  await choosePlugins("None");
  await ask("Continue without offering tools");
  await turn(2).locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 4);
  const continued = fixture.exchanges[3];
  assert.equal(continued.model, "gpt-5.5");
  assert.equal(continued.tools?.length ?? 0, 0);
  assert.equal(continued.reasoning_effort, "none", "Prior tool history still needs model compatibility");
  assert.deepEqual(continued.messages.filter(message => message.role === "tool"), completed);
  assert.ok(continued.messages.some(message => message.tool_calls?.some(call => call.id === completed[0].tool_call_id)));
  const asks = commands.filter(command => command.kind === "ask");
  assert.equal(asks.length, 3);
  assert.ok(asks.every(command => command.thread === first.thread && command.effort === null));
  assert.deepEqual(asks.at(-1).plugins, []);
  assert.equal(commands.filter(command => command.kind === "decide").length, 1);
  await finish(2, " with the earlier result");
  assert.equal(fixture.listings.length, 0);
  await desktop.close(true);
});
