import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "../desktop.mjs";

test("reconnect preserves the selected deployment while clearing discovered client alternatives", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const reconnected = Promise.withResolvers();
  let drop;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    if (drop) reconnected.resolve();
    else drop = () => Promise.all([socket.close(), server.close()]);
  });
  const online = () => page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await page.reload();
  await online();
  await page.locator("#prompt").click();
  await page.keyboard.press("Control+Comma");
  const displaySettings = page.getByRole("dialog", { name: "Settings", exact: true });
  await displaySettings.getByRole("button", { name: "Appearance", exact: true }).click();
  await displaySettings.getByRole("checkbox", { name: "Show context usage when available" }).check();
  await page.keyboard.press("Escape");
  await displaySettings.waitFor({ state: "hidden" });


  // The fixture rejects the first listing and stalls the second. Its third
  // advertises a 128k model with a 32k deployment and two effort overrides.
  const select = page.getByTitle("Select model");
  const load = page.getByRole("button", { name: "Refresh models" });
  await select.click();
  await page.getByText(/Models unavailable/).waitFor();
  await load.click();
  for (let i = 0; i < 100 && fixture.listings.length < 2; i++) await delay(30);
  assert.equal(fixture.listings.length, 2);
  await page.keyboard.press("Escape");
  await select.click();
  await load.click();
  const search = page.getByRole("combobox", { name: "Search models" });
  await page.waitForFunction(() => document.getElementById("catalog-status").hidden);
  await search.fill("vendor/fixture");
  await search.press("Enter");
  const levels = page.getByRole("combobox", { name: "Reasoning effort" });
  await levels.selectOption("high");
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Use the selected deployment");
  assert.equal(fixture.listings.length, 3);

  await drop();
  await reconnected.promise;
  await online();
  await levels.locator("option[value=high]:enabled").waitFor({ state: "attached" });
  assert.deepEqual(await levels.locator("option:enabled").allTextContents(), ["Default", "Low", "High"]);
  assert.equal(await levels.inputValue(), "high");
  await page.keyboard.press("Alt+m");
  const menu = page.getByRole("menu", { name: "Recent models" });
  await menu.waitFor();
  assert.equal(await menu.getByRole("menuitem", { name: /vendor\/swift/ }).count(), 0);
  await menu.getByRole("menuitem", { name: /vendor\/fixture/ }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await prompt.inputValue(), "Use the selected deployment");
  assert.equal(fixture.listings.length, 3);
  assert.equal(fixture.exchanges.length, 0);

  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges[0].model, "vendor/fixture");
  assert.equal(fixture.exchanges[0].reasoning?.effort, "high");
  fixture.finish(" done", 8000);
  await page.getByRole("img", { name: "Context usage: 25%", exact: true }).focus();
  await page.getByRole("tooltip").getByText("8k / 32k tokens used", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(fixture.listings.length, 3);
  await desktop.close(true);
});
