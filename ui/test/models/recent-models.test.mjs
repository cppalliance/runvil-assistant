import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "../desktop.mjs";

test("recent selectors and effort pairs survive same-origin reload without selecting or replacing the draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let discovery = false;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "browse" && !discovery) socket.send(JSON.stringify({ kind: "catalog", id: command.id, models: null }));
      else server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection").textContent === "");
  const prompt = page.getByRole("textbox", { name: "Message" });
  const menu = page.getByRole("menu", { name: "Recent models" });
  const items = menu.getByRole("menuitem");
  const levels = page.getByRole("combobox", { name: "Reasoning effort" });
  const open = async () => {
    await page.keyboard.press("Alt+m");
    await menu.waitFor();
  };
  const switchTo = async name => {
    await page.getByTitle("Select model").click();
    const input = page.getByRole("textbox", { name: "Runvil model" });
    await input.fill(name);
    await input.press("Enter");
  };
  const ask = async (query, level) => {
    await prompt.fill(query);
    await prompt.press("Enter");
    await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
    await page.keyboard.press("Alt+m");
    assert.ok(await menu.isHidden());
    assert.equal(fixture.exchanges.at(-1).reasoning?.effort, level);
    fixture.finish(" " + query);
    await page.getByText("Hello " + query, { exact: true }).waitFor();
  };
  await prompt.click();
  await page.keyboard.press("Alt+m");
  assert.ok(await menu.isHidden());
  const model = "openrouter/openai/gpt-5.4-mini";
  await switchTo(model);
  await levels.selectOption("high");
  await ask("first", "high");
  await levels.selectOption("low");
  await ask("second", "low");
  await ask("third", "low");
  await switchTo("openrouter/vendor/swift");
  const draft = "Leave this alone";
  await prompt.fill(draft);
  await prompt.evaluate(node => node.setSelectionRange(6, 10));
  const checkDraft = async () => {
    await menu.waitFor({ state: "hidden" });
    assert.deepEqual(await prompt.evaluate(node => [
      document.activeElement === node, node.value, node.selectionStart, node.selectionEnd,
    ]), [true, draft, 6, 10]);
  };
  await open();
  assert.deepEqual(await items.allTextContents(), [
    "1" + model + "Low", "2" + model + "High", "3openrouter/vendor/swift",
  ]);
  const panel = await menu.boundingBox();
  const composer = await page.locator(".composer").boundingBox();
  assert.ok(Math.abs(panel.width - composer.width) < 1 && panel.y + panel.height < composer.y);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../recent-models.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  await checkDraft();
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/swift");
  await open();
  await page.keyboard.press("2");
  await checkDraft();
  assert.equal(await levels.inputValue(), "high");
  await open();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await checkDraft();
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/swift");
  await open();
  await items.first().click();
  await checkDraft();
  assert.equal(await levels.inputValue(), "low");
  assert.equal(fixture.listings.length, 0);
  assert.equal(fixture.exchanges.length, 3);
  await ask("last", "low");
  // An unsent chat owns its persisted model choice. Completed chats instead
  // restore the last turn's model when cold history arrives.
  await prompt.press("Control+n");
  await switchTo("openrouter/vendor/swift");
  await prompt.fill(draft);
  const draftPath = join(profile, "state", "drafts.json");
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await readFile(draftPath, "utf8").catch(() => "")).includes(draft)) break;
    await delay(30);
  }
  assert.ok((await readFile(draftPath, "utf8")).includes(draft));
  const origin = new URL(page.url()).origin;
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection").textContent === "");
  assert.equal(new URL(page.url()).origin, origin);
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/swift");
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(fixture.exchanges.length, 4);
  // A saved effort pair has no authority until its model is inspected again.
  await open();
  assert.deepEqual(await items.allTextContents(), ["1openrouter/vendor/swift", "2" + model]);
  await page.keyboard.press("Escape");
  await page.getByTitle("Select model").click();
  assert.deepEqual(await page.locator("#model-results [role=option]").allTextContents(), [
    "openrouter/vendor/swiftRecent", model + "Recent",
  ]);
  await page.keyboard.press("Escape");
  await switchTo(model);
  await levels.waitFor();
  await prompt.evaluate(node => node.setSelectionRange(6, 10));
  await open();
  assert.deepEqual(await items.allTextContents(), ["1" + model + "Low", "2" + model + "High", "3" + model]);
  await page.keyboard.press("2");
  await checkDraft();
  assert.equal(await levels.inputValue(), "high");
  assert.equal(fixture.exchanges.length, 4);
  assert.equal(fixture.listings.length, 0);
  // A new provider profile invalidates both previously confirmed overrides.
  discovery = true;
  await switchTo("openrouter/vendor/swift");
  await page.getByTitle("Select model").click();
  const load = page.getByRole("button", { name: "Refresh models" });
  await load.click();
  await page.getByText(/Models unavailable/).waitFor();
  await load.click();
  await page.getByText(/Loading models from/).waitFor();
  for (let i = 0; i < 100 && fixture.listings.length < 2; i++) await delay(30);
  assert.equal(fixture.listings.length, 2);
  await page.keyboard.press("Escape");
  await page.getByTitle("Select model").click();
  await load.click();
  await page.waitForFunction(() => document.getElementById("catalog-status").hidden);
  await page.keyboard.press("Escape");
  await open();
  assert.deepEqual(await items.allTextContents(), [
    "1openrouter/vendor/swift", "2" + model, "3openrouter/other/model",
  ]);
  await page.keyboard.press("2");
  await levels.waitFor();
  assert.equal(await levels.inputValue(), "");
  // The fourth model is only in the provider listing. Search it without another fetch.
  await prompt.fill("/model fixture");
  const match = page.getByRole("listbox", { name: "Matching models" }).getByRole("option");
  assert.equal(await match.textContent(), "openrouter/vendor/fixture");
  await prompt.press("Enter");
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/fixture");
  assert.equal(await prompt.inputValue(), "");
  assert.equal(fixture.listings.length, 3);
  await desktop.close(true);
});
