import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "../desktop.mjs";

test("keep the draft until the refreshed deployment confirms High or the user chooses Default", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let hold = false;
  let allowListing = false;
  let release;
  const inspections = [];
  const asks = [];
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "browse" && !allowListing) { socket.send(JSON.stringify({ kind: "catalog", id: command.id, models: null })); return; }
      if (command.kind === "ask") asks.push(command);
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
  const load = page.getByRole("button", { name: "Refresh models" });
  const model = page.getByRole("textbox", { name: "Runvil model" });
  const search = page.getByRole("combobox", { name: "Search models" });
  const picker = page.getByRole("combobox", { name: "Reasoning effort" });
  const options = picker.locator("option:enabled");
  const prompt = page.getByRole("textbox", { name: "Message" });
  const send = page.getByRole("button", { name: "Send", exact: true });
  const checking = page.locator("#effort-notice").filter({ hasText: "Checking reasoning effort…" });
  const unavailable = page.locator("#effort-notice").filter({ hasText: "Choose an available reasoning effort or Default." });
  const draft = "Continue here";
  const file = { kind: "text", name: "notes.txt", text: "Keep these notes" };
  const chip = page.locator("#selected").getByText(file.name, { exact: true });
  const blocked = async hint => {
    await hint.waitFor();
    assert.equal(await picker.inputValue(), "high");
    assert.deepEqual(await options.allTextContents(), ["Default"]);
    assert.ok(await picker.locator("option:checked").isDisabled());
    assert.ok(await send.isDisabled());
    await prompt.press("Enter");
    assert.equal(await prompt.inputValue(), draft);
    assert.ok(await chip.isVisible());
    assert.equal(await page.locator("article").count(), 0);
    assert.equal(asks.length, 0);
    assert.equal(fixture.exchanges.length, 0);
  };
  await prompt.fill(draft);
  await page.locator("#source").setInputFiles({
    name: file.name, mimeType: "text/plain", buffer: Buffer.from(file.text),
  });
  await chip.waitFor();
  await select.click();
  await model.fill("openrouter/openai/gpt-5.4-mini");
  await model.press("Enter");
  await picker.selectOption("high");
  const before = await options.allTextContents();
  const attempts = inspections.length;
  allowListing = true;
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
    { id: "vendor/fixture", reasoning: { required: false, supported_efforts: ["low", "high"] } },
  ] }));
  await page.waitForFunction(() => document.getElementById("catalog-status").hidden);
  await search.fill("vendor/fixture");
  await search.press("Enter");
  await picker.selectOption("high");
  assert.deepEqual(await options.allTextContents(), ["Default", "Low", "High"]);

  // Keep the refreshed inspection in flight until the picker is visible.
  hold = true;
  await select.click();
  await load.click();
  await page.waitForFunction(() => document.getElementById("catalog-status").hidden);
  await search.press("Escape");
  await picker.waitFor();
  await blocked(checking);
  for (let i = 0; i < 100 && !release; i++) await delay(30);
  assert.equal(inspections.at(-1), "openrouter/vendor/fixture");
  assert.ok(release);
  hold = false;
  release();
  await picker.locator("option[value=low]:enabled").waitFor({ state: "attached" });
  assert.equal(await picker.inputValue(), "high");
  assert.deepEqual(await options.allTextContents(), ["Default", "Low", "High"]);
  assert.ok(await checking.isHidden());
  assert.ok(await send.isEnabled());

  // The fourth listing removes all overrides. Preserve the explicit
  // selection until the user chooses Default. Never silently change it.
  await select.click();
  await load.click();
  await page.waitForFunction(() => document.getElementById("catalog-status").hidden);
  await search.press("Escape");
  await picker.waitFor();
  await page.setViewportSize({ width: 390, height: 758 });
  await blocked(unavailable);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../effort-unavailable.png"), scale: "css" });
  }
  await picker.selectOption("");
  await picker.waitFor({ state: "hidden" });
  assert.ok(await unavailable.isHidden());
  assert.ok(await send.isEnabled());
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(asks.length, 1);
  assert.equal(asks[0].prompt, draft);
  assert.deepEqual(asks[0].files, [file]);
  assert.equal(asks[0].effort, null);
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(fixture.exchanges[0].reasoning?.effort, undefined);
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await stop.click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(asks.length, 1);
  await desktop.close(true);
});

test("Default works with unverified thinking and High is offered only on a verified model", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const connecting = page.waitForEvent("websocket");
  await page.reload();
  const socket = await connecting;
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  const select = page.getByTitle("Select model");
  const load = page.getByRole("button", { name: "Refresh models" });
  const search = page.getByRole("combobox", { name: "Search models" });
  const picker = page.getByRole("combobox", { name: "Reasoning effort" });
  const prompt = page.getByRole("textbox", { name: "Message" });
  await select.click();
  await page.getByText(/Models unavailable/).waitFor();
  await load.click();
  for (let i = 0; i < 100 && !fixture.listings[1]; i++) await delay(30);
  assert.ok(fixture.listings[1]);
  fixture.listings[1].end(JSON.stringify({ data: [
    { id: "vendor/sparse", reasoning: { supported_efforts: ["low", "high"] } },
    { id: "vendor/verified", reasoning: { required: false, supported_efforts: ["low", "high"] } },
  ] }));

  // The picker is also hidden while inspection is pending. Wait for its result.
  await search.fill("vendor/sparse");
  const inspection = socket.waitForEvent("framereceived", ({ payload }) => {
    const event = JSON.parse(String(payload));
    return event.kind === "levels" && event.model === "openrouter/vendor/sparse";
  });
  await search.press("Enter");
  const { payload } = await inspection;
  assert.deepEqual(JSON.parse(String(payload)).levels, []);
  assert.ok(await picker.isHidden());

  const ask = async text => {
    await prompt.fill(text);
    await prompt.press("Enter");
    const answer = page.locator(".answer").last();
    await answer.getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" done");
    await answer.getByText("Hello done", { exact: true }).waitFor();
  };
  await ask("Use Default");
  await select.click();
  const model = page.getByRole("textbox", { name: "Runvil model" });
  await model.fill("openrouter/vendor/verified");
  await model.press("Enter");
  await picker.selectOption("high");
  assert.deepEqual(await picker.locator("option:enabled").allTextContents(), ["Default", "Low", "High"]);
  await ask("Use High");
  assert.deepEqual(fixture.exchanges.map(request => [request.model, request.reasoning?.effort]),
    [["vendor/sparse", undefined], ["vendor/verified", "high"]]);
  await desktop.close(true);
});
