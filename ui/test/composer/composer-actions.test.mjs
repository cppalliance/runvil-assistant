import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { savedState, session } from "../desktop.mjs";

async function reachable(page) {
  await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
  const controls = page.locator('.composer .actions :is(button, select):visible');
  const composer = await page.locator(".composer").boundingBox();
  for (const control of await controls.all()) {
    await control.scrollIntoViewIfNeeded();
    const bounds = await control.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(bounds && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1,
      (await control.getAttribute("id") || await control.textContent()) + ": " + JSON.stringify(bounds));
    assert.ok(bounds.x >= composer.x && bounds.x + bounds.width <= composer.x + composer.width,
      "Control stays inside composer: " + JSON.stringify(bounds));
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= viewport.height + 1, JSON.stringify(bounds));
  }
  assert.ok((await page.locator("#model-name").boundingBox()).width >= 40, "The model name stays readable");
}

test("narrow composer keeps model, effort, generation limit, approval and Send reachable with a rich draft", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project");
  await mkdir(root); await mkdir(join(profile, "state"));
  await writeFile(join(root, "review.txt"), "Read only after approval");
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }], selected: 0,
    items: [{ text: "Pending review", project: "project", model: "openrouter/vendor/fixture" },
      { title: "Rich comparison", text: "Keep rich draft", project: "project", model: "openrouter/vendor/fixture" }],
  })));
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "inspect") client.send(JSON.stringify({ kind: "levels", model: command.model, levels: ["low", "high"] }));
      else server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  fixture.requestCommands({ path: "/project/review.txt" });
  await page.locator("#send").click();
  await page.getByRole("button", { name: "Deny", exact: true }).waitFor();
  await page.locator("nav .chat").filter({ hasText: "Rich comparison" }).click();
  const prompt = page.locator("#prompt");
  const text = "Keep this exact rich draft\nChoose the controls without sending";
  await prompt.fill(text);
  const image = await page.screenshot({ clip: { x: 0, y: 0, width: 24, height: 24 }, scale: "css" });
  await page.locator("#source").setInputFiles([
    { name: "reference.png", mimeType: "image/png", buffer: image },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Retain these attachment bytes") },
  ]);
  await page.locator("#selected").getByRole("button", { name: "Open file notes.txt", exact: true }).waitFor();
  const imageUrl = await page.locator("#selected img").getAttribute("src");
  await page.setViewportSize({ width: 390, height: 740 });
  await reachable(page);

  await page.getByTitle("Select model", { exact: true }).click();
  const model = "openrouter/vendor/a-long-model-name-with-several-descriptive-words-and-a-version-number";
  await page.getByRole("textbox", { name: "Runvil model", exact: true }).fill(model);
  await page.getByRole("button", { name: "Use model", exact: true }).click();
  await page.locator("#effort").selectOption("high");
  await page.getByTitle("Generation limit", { exact: true }).click();
  const limit = page.getByRole("dialog", { name: "Generated tokens per request", exact: true });
  await limit.getByRole("checkbox").uncheck();
  await limit.getByRole("textbox", { name: "Limit", exact: true }).fill("4294967295");
  await limit.getByRole("button", { name: "Apply", exact: true }).click();
  await reachable(page);
  assert.equal(await page.locator("#generation-limit-value").textContent(), "4294967295");
  assert.equal(await prompt.inputValue(), text);
  assert.equal(await page.locator("#selected img").getAttribute("src"), imageUrl);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide"].includes(command.kind)).length, 1);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "composer-actions-narrow.png"), scale: "css" });

  await page.locator("#expand-prompt").click();
  assert.equal(await page.locator("#expand-prompt").getAttribute("aria-expanded"), "true");
  await reachable(page);
  await page.getByTitle("Generation limit", { exact: true }).click();
  await limit.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await prompt.inputValue(), text);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "composer-actions-expanded.png"), scale: "css" });
  await page.locator("#expand-prompt").click();

  await page.locator(".approval-jump").click();
  await page.getByRole("button", { name: "Deny", exact: true }).waitFor();
  assert.equal(commands.filter(command => command.kind === "decide").length, 0);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search chats", exact: true }).fill("Rich comparison");
  await page.getByRole("option").filter({ hasText: "Rich comparison" }).click();
  await page.waitForFunction(expected => document.querySelector("#prompt")?.value === expected, text);
  assert.equal(await prompt.inputValue(), text);
  assert.equal(await page.locator("#selected img").getAttribute("src"), imageUrl);
  await reachable(page);

  for (const width of [540, 580, 620, 1121]) {
    await page.setViewportSize({ width, height: 800 });
    await reachable(page);
  }
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "composer-actions-normal.png"), scale: "css" });
  await page.locator("#toggle-panel").click();
  await page.locator("#file-viewer").waitFor();
  await reachable(page);
  await page.locator("#toggle-panel").click();
  await page.setViewportSize({ width: 390, height: 740 });
  // The layout fixture advertises levels; its provider descriptor uses Default.
  await page.locator("#effort").selectOption("");
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor().catch(async error => {
    error.message += "\nTranscript: " + await page.locator("#transcript").innerText();
    throw error;
  });
  const sent = commands.filter(command => command.kind === "ask");
  assert.equal(sent.length, 2);
  assert.equal(sent[1].prompt, text);
  assert.equal(sent[1].model, model);
  assert.equal(sent[1].effort, null);
  assert.equal(sent[1].maxTokens, 4294967295);
  fixture.finish(" draft sent explicitly");
  await page.locator(".answer").last().getByText("Hello draft sent explicitly", { exact: true }).waitFor();
  await desktop.close(true);
});
