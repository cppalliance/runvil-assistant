import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "./desktop.mjs";

test("withdraw old reasoning levels while the new deployment is being inspected", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let hold = false;
  let release;
  const inspections = [];
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "inspect") {
        inspections.push(command.model);
        if (hold) {
          release = () => server.send(frame);
          return;
        }
      }
      server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  const select = page.getByTitle("Select model");
  const load = page.getByRole("button", { name: "Load models" });
  const model = page.getByRole("textbox", { name: "Runvil model" });
  const search = page.getByRole("combobox", { name: "Search models" });
  const picker = page.getByRole("combobox", { name: "Reasoning effort" });
  const options = picker.locator("option:enabled");
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Continue here");
  await select.click();
  await model.fill("openrouter/openai/gpt-5.4-mini");
  await model.press("Enter");
  await picker.selectOption("high");
  const before = await options.allTextContents();
  const attempts = inspections.length;
  await select.click();
  await load.click();
  await page.getByText(/Models unavailable/).waitFor();
  await page.keyboard.press("Escape");
  await picker.waitFor();
  assert.deepEqual(await options.allTextContents(), before);
  assert.equal(inspections.length, attempts);

  // Resolve the fixture's second, normally stalled response explicitly.
  await select.click();
  await load.click();
  for (let i = 0; i < 100 && !fixture.listings[1]; i++) await delay(30);
  assert.ok(fixture.listings[1]);
  fixture.listings[1].end(JSON.stringify({ data: [
    { id: "vendor/fixture", reasoning: { supported_efforts: ["low", "high"] } },
  ] }));
  await search.waitFor();
  await search.press("Enter");
  await picker.selectOption("high");
  assert.deepEqual(await options.allTextContents(), ["Default", "Low", "High"]);

  // Keep the refreshed inspection in flight until the picker is visible.
  hold = true;
  await select.click();
  await load.click();
  await search.waitFor();
  await search.press("Escape");
  await picker.waitFor();
  assert.equal(await picker.inputValue(), "high");
  assert.deepEqual(await options.allTextContents(), ["Default"]);
  assert.ok(await picker.locator("option:checked").isDisabled());
  for (let i = 0; i < 100 && !release; i++) await delay(30);
  assert.equal(inspections.at(-1), "openrouter/vendor/fixture");
  assert.ok(release);
  hold = false;
  release();
  await picker.locator("option[value=low]:enabled").waitFor({ state: "attached" });
  assert.equal(await picker.inputValue(), "high");
  assert.deepEqual(await options.allTextContents(), ["Default", "Low", "High"]);

  // The fourth listing removes all overrides. Preserve the explicit
  // selection until the user chooses Default. Never silently change it.
  await select.click();
  await load.click();
  await search.waitFor();
  await search.press("Escape");
  await picker.waitFor();
  assert.deepEqual(await options.allTextContents(), ["Default"]);
  await picker.selectOption("");
  await picker.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Continue here");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
