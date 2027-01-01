import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chooseModel, session } from "../desktop.mjs";

const dialog = page => page.getByRole("dialog", { name: "Generated tokens per request", exact: true });
async function setLimit(page, value) {
  await page.getByTitle("Generation limit", { exact: true }).click();
  const panel = dialog(page);
  await panel.getByRole("checkbox").setChecked(value === null);
  if (value !== null) await panel.getByRole("textbox", { name: "Limit", exact: true }).fill(String(value));
  await panel.getByRole("button", { name: "Apply", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
}
const shown = page => page.locator("#generation-limit-value").textContent();
const live = page => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
async function finish(page, fixture, suffix = " done", reason = "stop") {
  fixture.finish(suffix, 50, reason);
  await page.waitForFunction(() => !document.querySelector("#send.stop"));
}

test("generation dialog preserves rich drafts, rejects invalid/stale choices and contains keys in narrow layout", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await chooseModel(page);
  const editor = page.getByRole("textbox", { name: "Message", exact: true });
  await editor.fill("Rich draft"); await editor.press("End"); await page.keyboard.type("Z");
  await page.locator("#source").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Retain attachment") });
  await page.locator("#selected").getByText("note.txt", { exact: true }).waitFor();
  await editor.evaluate(node => node.setSelectionRange(2, 7, "backward"));
  const selection = await editor.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]);
  const opener = page.getByTitle("Generation limit", { exact: true }), panel = dialog(page);
  await opener.click();
  const input = panel.getByRole("textbox", { name: "Limit", exact: true });
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../generation-limit-wide.png"), scale: "css" });
  await panel.getByRole("checkbox").uncheck();
  for (const invalid of ["0", "-1", "1.5", "1e3", "4294967296"]) {
    await input.fill(invalid); await panel.getByRole("button", { name: "Apply", exact: true }).click();
    assert.ok(await panel.isVisible()); assert.equal(await shown(page), "Default");
    assert.equal(await input.getAttribute("aria-invalid"), "true");
  }
  await input.fill(""); await input.focus(); await page.keyboard.type("1024");
  await input.dispatchEvent("compositionstart"); await input.press("Enter"); await input.press("Escape");
  assert.ok(await panel.isVisible()); assert.equal(await shown(page), "Default");
  await input.dispatchEvent("compositionend");
  await page.keyboard.down("Enter"); await panel.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await shown(page), "1024"); assert.equal(await editor.inputValue(), "Rich draftZ");
  assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]), selection);
  await editor.focus(); await editor.press("Control+z"); assert.equal(await editor.inputValue(), "Rich draft");
  await editor.press("Control+End"); await page.keyboard.type("X");
  await opener.click(); await input.fill(""); await input.focus(); await page.keyboard.type("2048");
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await shown(page), "1024");
  await editor.focus(); await editor.press("Control+z"); assert.equal(await editor.inputValue(), "Rich draft");
  await opener.click(); await input.fill("4096");
  await page.keyboard.down("Escape"); await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.equal(await shown(page), "1024");
  await page.getByTitle("Select model").click();
  await page.getByRole("textbox", { name: "Runvil model" }).fill("openrouter/other/model");
  await page.getByRole("button", { name: "Use model" }).click();
  assert.equal(await shown(page), "1024");
  assert.ok(await page.locator("#selected").getByText("note.txt", { exact: true }).isVisible());
  await opener.click(); await input.fill("8192");
  await page.locator("#create").evaluate(node => node.click());
  await panel.waitFor({ state: "hidden" }); assert.equal(await shown(page), "Default");
  await page.getByRole("button", { name: "Rich draft", exact: true }).click();
  assert.equal(await shown(page), "1024");
  await page.setViewportSize({ width: 390, height: 700 });
  await opener.click();
  for (const control of [input, panel.getByRole("checkbox"), panel.getByRole("button", { name: "Apply", exact: true }),
    panel.getByRole("button", { name: "Cancel", exact: true })]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 700, JSON.stringify(box));
  }
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../generation-limit-narrow.png"), scale: "css" });
  await panel.getByRole("checkbox").check(); await panel.getByRole("button", { name: "Apply", exact: true }).click();
  assert.equal(await shown(page), "Default");
  assert.equal(fixture.exchanges.length, 0);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length, 0);
  await desktop.close(true);
});

test("caps reach each tool request; paused queued turns use new settings and restart restores only eligible choices", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await chooseModel(page);
  const editor = page.getByRole("textbox", { name: "Message", exact: true });
  await setLimit(page, 1024); assert.equal(fixture.exchanges.length, 0);
  fixture.requestCommands({ target_directory: "/" });
  await editor.fill("Capped tool turn"); await editor.press("Enter");
  await page.getByRole("button", { name: "Allow once", exact: true }).click(); await live(page);
  assert.equal(fixture.exchanges.length, 2);
  for (const request of fixture.exchanges) {
    assert.equal(request.max_tokens, 1024); assert.equal(request.max_completion_tokens, undefined);
    assert.equal(request.model, "vendor/fixture");
  }
  assert.ok(fixture.exchanges[1].messages.some(message => message.role === "tool"));
  const opener = page.getByTitle("Generation limit", { exact: true });
  assert.ok(await opener.isDisabled());
  await editor.fill("Queued later"); await editor.press("Control+Enter");
  const queue = page.getByRole("region", { name: "Queued messages" });
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  await finish(page, fixture, " incomplete", "length");
  await page.getByText("Queue paused", { exact: true }).waitFor();
  await page.locator('[aria-description^="The provider reported a token limit."]').waitFor();
  assert.equal(fixture.exchanges.length, 2);
  await queue.getByRole("button", { name: "Queued message actions", exact: true }).click();
  await queue.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  assert.ok(await opener.isDisabled());
  await page.getByRole("button", { name: "Cancel edit", exact: true }).click();
  await setLimit(page, 2048);
  await queue.getByRole("button", { name: "Resume", exact: true }).click(); await live(page);
  assert.equal(fixture.exchanges.length, 3); assert.equal(fixture.exchanges[2].max_tokens, 2048);
  const queued = commands.find(command => command.kind === "askQueued");
  assert.equal(queued.input.maxTokens, 2048);
  await finish(page, fixture);
  await setLimit(page, 8192); await editor.fill("Existing unsent setting is not durable");
  await page.locator("#create").click(); await chooseModel(page);
  assert.equal(await shown(page), "Default");
  await editor.fill("Default other chat"); await editor.press("Enter"); await live(page);
  assert.equal(fixture.exchanges.length, 4); assert.equal(fixture.exchanges[3].max_tokens, undefined);
  assert.equal(fixture.exchanges[3].max_completion_tokens, undefined);
  await finish(page, fixture);
  await page.locator("#create").click(); await chooseModel(page);
  await editor.fill("Saved capped draft"); await setLimit(page, 4096);
  await desktop.close(true);

  desktop = await launch(); page = desktop.page;
  await page.getByRole("button", { name: "Saved capped draft", exact: true }).click();
  assert.equal(await shown(page), "4096"); assert.equal(await page.locator("#prompt").inputValue(), "Saved capped draft");
  await page.getByRole("button", { name: "Capped tool turn", exact: true }).click();
  assert.equal(await shown(page), "2048", "cold history restores the last submitted choice");
  await page.getByRole("button", { name: "Default other chat", exact: true }).click();
  assert.equal(await shown(page), "Default"); assert.equal(fixture.exchanges.length, 4);
  await desktop.close(true);
});

test("model-combination rejection has no provider effects and recovers through changed limit and explicit Send", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await page.getByTitle("Select model").click();
  await page.getByText(/Models unavailable/).waitFor();
  await page.getByRole("textbox", { name: "Runvil model" }).fill("openrouter/vendor/fixture");
  await page.getByRole("button", { name: "Use model" }).click();
  await page.getByTitle("Select model").click();
  const load = page.getByRole("button", { name: "Refresh models" });
  await page.getByText(/Models unavailable/).waitFor();
  await load.click();
  for (let i = 0; i < 100 && !fixture.listings[1]; i++) await delay(25);
  assert.ok(fixture.listings[1]);
  fixture.listings[1].end(JSON.stringify({ data: [{ id: "vendor/fixture", context_length: 128000 }] }));
  await page.waitForFunction(() => document.getElementById("catalog-status").hidden);
  await page.getByRole("listbox", { name: "Provider models" }).getByRole("option").waitFor();
  await page.keyboard.press("Escape");
  await setLimit(page, 128000);
  const editor = page.getByRole("textbox", { name: "Message", exact: true });
  await editor.fill("Recover this rejected request"); await editor.press("Enter");
  await page.getByText("These model settings cannot be used together. Change the generated-token limit, model or reasoning level.", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 0);
  assert.equal(await editor.inputValue(), "Recover this rejected request");
  await setLimit(page, 1024); assert.equal(fixture.exchanges.length, 0);
  await editor.press("Enter"); await live(page);
  assert.equal(fixture.exchanges.length, 1); assert.equal(fixture.exchanges[0].max_tokens, 1024);
  await finish(page, fixture);
  await desktop.close(true);
});
