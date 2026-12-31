import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { mkdir, readFile, rename, rmdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chooseModel, session } from "../desktop.mjs";

const dialog = page => page.getByRole("dialog", { name: "Tool calls per turn", exact: true });
async function setLimit(page, value) {
  await page.getByTitle("Tool calls", { exact: true }).click();
  const panel = dialog(page);
  await panel.getByRole("checkbox").setChecked(value === null);
  if (value !== null) await panel.getByRole("textbox", { name: "Maximum calls", exact: true }).fill(String(value));
  await panel.getByRole("button", { name: "Apply", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
}
const shown = page => page.locator("#tool-limit-value").textContent();
const live = page => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
async function finish(page, fixture, suffix = " done", reason = "stop") {
  fixture.finish(suffix, 50, reason);
  await page.waitForFunction(() => !document.querySelector("#send.stop"));
}

test("tool dialog preserves rich drafts, rejects invalid/stale choices and contains keys in narrow layout", {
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
  const opener = page.getByTitle("Tool calls", { exact: true }), panel = dialog(page);
  await opener.click();
  const input = panel.getByRole("textbox", { name: "Maximum calls", exact: true });
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../tool-limit-wide.png"), scale: "css" });
  await panel.getByRole("checkbox").uncheck();
  for (const invalid of ["0", "-1", "1.5", "1e3", "65"]) {
    await input.fill(invalid); await panel.getByRole("button", { name: "Apply", exact: true }).click();
    assert.ok(await panel.isVisible()); assert.equal(await shown(page), "Default (64)");
    assert.equal(await input.getAttribute("aria-invalid"), "true");
  }
  await input.fill(""); await input.focus(); await page.keyboard.type("4");
  await input.dispatchEvent("compositionstart"); await input.press("Enter"); await input.press("Escape");
  assert.ok(await panel.isVisible()); assert.equal(await shown(page), "Default (64)");
  await input.dispatchEvent("compositionend");
  await page.keyboard.down("Enter"); await panel.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await shown(page), "4"); assert.equal(await editor.inputValue(), "Rich draftZ");
  assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]), selection);
  await editor.focus(); await editor.press("Control+z"); assert.equal(await editor.inputValue(), "Rich draft");
  await editor.press("Control+End"); await page.keyboard.type("X");
  await opener.click(); await input.fill(""); await input.focus(); await page.keyboard.type("2");
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await shown(page), "4");
  await editor.focus(); await editor.press("Control+z"); assert.equal(await editor.inputValue(), "Rich draft");
  await opener.click(); await input.fill("8");
  await page.keyboard.down("Escape"); await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.equal(await shown(page), "4");
  await page.getByTitle("Generation limit", { exact: true }).click();
  const generated = page.getByRole("dialog", { name: "Generated tokens per request", exact: true });
  await generated.getByRole("checkbox").uncheck();
  await generated.getByRole("textbox", { name: "Limit", exact: true }).fill("1024");
  await generated.getByRole("button", { name: "Apply", exact: true }).click();
  assert.equal(await shown(page), "4");
  await page.getByTitle("Select model").click();
  await page.getByRole("textbox", { name: "Runvil model" }).fill("openrouter/other/model");
  await page.getByRole("button", { name: "Use model" }).click();
  assert.equal(await shown(page), "4");
  assert.ok(await page.locator("#selected").getByText("note.txt", { exact: true }).isVisible());
  await opener.click(); await input.fill("16");
  await page.locator("#create").evaluate(node => node.click());
  await panel.waitFor({ state: "hidden" }); assert.equal(await shown(page), "Default (64)");
  await page.getByRole("button", { name: "Rich draft", exact: true }).click();
  assert.equal(await shown(page), "4");
  await page.setViewportSize({ width: 390, height: 700 });
  await opener.click();
  for (const control of [input, panel.getByRole("checkbox"), panel.getByRole("button", { name: "Apply", exact: true }),
    panel.getByRole("button", { name: "Cancel", exact: true })]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 700, JSON.stringify(box));
  }
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../tool-limit-narrow.png"), scale: "css" });
  await panel.getByRole("checkbox").check(); await panel.getByRole("button", { name: "Apply", exact: true }).click();
  assert.equal(await shown(page), "Default (64)");
  assert.equal(await page.locator("#generation-limit-value").textContent(), "1024");
  for (const control of [opener, page.getByTitle("Generation limit", { exact: true }), page.locator("#choose"), page.locator("#send")]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
  }
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../tool-limit-composer-narrow.png"), scale: "css" });
  assert.equal(fixture.exchanges.length, 0);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length, 0);
  await desktop.close(true);
});

async function until(predicate) {
  for (let attempt = 0; attempt < 200 && !predicate(); attempt++) await delay(25);
  assert.ok(predicate(), "Expected tool activity did not arrive");
}

test("four calls bound a batch including denial; paused queued turns capture a separate budget and cold history restores it", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  const commands = [], events = [];
  page.on("websocket", socket => {
    socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload))));
    socket.on("framereceived", ({ payload }) => {
      const wire = JSON.parse(String(payload)); if (wire.kind === "turn") events.push(wire.event);
    });
  });
  await page.reload(); await chooseModel(page); await setLimit(page, 4);
  const editor = page.locator("#prompt"), opener = page.getByTitle("Tool calls", { exact: true });
  await page.locator("#source").setInputFiles({ name: "sample.txt", mimeType: "text/plain",
    buffer: Buffer.from("Fixture destination\n".repeat(7000)) });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  fixture.requestCommands(...Array.from({ length: 5 }, (_, offset) => ({ path: "/sample.txt", offset: offset + 1, limit: 1 })));
  await editor.fill("Four-call turn"); await editor.press("Enter");
  await until(() => events.some(event => event.kind === "permission"));
  await page.locator("#create").click();
  assert.ok(await opener.isEnabled(), "another chat's approval does not lock this setting");
  await page.getByRole("button", { name: "Four-call turn", exact: true }).click();
  assert.ok(await opener.isDisabled());
  for (let call = 0; call < 4; call++) {
    await until(() => events.filter(event => event.kind === "permission").length === call + 1);
    await page.getByRole("button", { name: call ? "Allow once" : "Deny", exact: true }).last().click();
    await until(() => events.filter(event => event.kind === "output").length === call + 1);
  }
  await live(page);
  assert.equal(events.filter(event => event.kind === "permission").length, 4);
  assert.equal(events.filter(event => event.kind === "output" && event.outcome === "declined").length, 1);
  assert.equal(events.filter(event => event.kind === "output" && event.outcome === "completed").length, 3);
  assert.ok(events.some(event => event.kind === "blocked" && /remaining requests in this batch were skipped/.test(event.reason)));
  assert.equal(fixture.exchanges.length, 2);
  assert.ok(!fixture.exchanges[1].tools?.length, "tools withdrawn after the budget is used");
  assert.equal(fixture.exchanges[1].messages.filter(message => message.role === "tool").length, 5);
  assert.equal(fixture.exchanges[0].max_tokens, undefined);
  assert.ok(await opener.isDisabled());
  await page.reload(); await page.waitForFunction(() => document.querySelector("#send.stop"));
  assert.equal(await shown(page), "4"); assert.ok(await opener.isDisabled());
  assert.equal(fixture.exchanges.length, 2, "reconnecting never starts a fresh turn");
  await editor.fill("Queued with two calls"); await editor.press("Control+Enter");
  const queue = page.getByRole("region", { name: "Queued messages" });
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  await finish(page, fixture);
  await queue.getByRole("button", { name: "Queued message actions", exact: true }).click();
  await queue.getByRole("menuitem", { name: "Edit message", exact: true }).click();
  assert.ok(await opener.isDisabled());
  await page.getByRole("button", { name: "Cancel edit", exact: true }).click();
  await setLimit(page, 2); await queue.getByRole("button", { name: "Resume", exact: true }).click();
  await live(page);
  const queued = commands.find(command => command.kind === "askQueued");
  assert.equal(queued.input.maxToolCalls, 2); assert.equal(queued.input.maxTokens, null);
  assert.equal(commands.find(command => command.kind === "ask").maxToolCalls, 4);
  await finish(page, fixture);
  await setLimit(page, 8); await editor.fill("Later unsent setting");
  await page.locator("#create").click(); await chooseModel(page);
  assert.equal(await shown(page), "Default (64)");
  await editor.fill("Saved tool-limit draft"); await setLimit(page, 3);
  await desktop.close(true);
  desktop = await launch(); page = desktop.page;
  await page.getByRole("button", { name: "Saved tool-limit draft", exact: true }).click();
  assert.equal(await shown(page), "3");
  await page.getByRole("button", { name: "Four-call turn", exact: true }).click();
  assert.equal(await shown(page), "2", "restart restores the last submitted setting");
  assert.equal(fixture.exchanges.length, 3); await desktop.close(true);
});

test("applied choices work through save failure; shared retry saves text and independent duplication", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { profile, fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page); await page.locator("#prompt").fill("Save tool limit");
  await setLimit(page, 4);
  const path = join(profile, "state", "drafts.json");
  for (let attempt = 0; attempt < 100; attempt++) {
    const saved = await readFile(path, "utf8").then(JSON.parse).catch(() => null);
    if (saved?.items[0]?.maxToolCalls === 4) break;
    await delay(25);
  }
  assert.equal(JSON.parse(await readFile(path, "utf8")).items[0].maxToolCalls, 4);
  await rename(path, path + ".before"); await mkdir(path);
  await setLimit(page, 2);
  await page.locator("#draft-warning").getByText(/Couldn’t save drafts/).waitFor();
  assert.equal(await shown(page), "2"); assert.equal(await page.locator("#prompt").inputValue(), "Save tool limit");
  await rmdir(path); await rename(path + ".before", path);
  await page.keyboard.press("Control+Comma");
  await page.getByRole("button", { name: "Retry saving", exact: true }).click();
  await page.getByRole("button", { name: "Close settings", exact: true }).click();
  await page.locator("#draft-warning").waitFor({ state: "hidden" });
  assert.equal(JSON.parse(await readFile(path, "utf8")).items[0].maxToolCalls, 2);
  const source = await page.locator("nav .chat[aria-current=page]").elementHandle();
  assert.ok(source);
  await page.locator("#menus").getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Duplicate unsent draft", exact: true }).click();
  assert.equal(await shown(page), "2"); await setLimit(page, 3);
  await source.click(); assert.equal(await shown(page), "2");
  assert.equal(fixture.exchanges.length, 0); await desktop.close(true);
});

test("tool failure consumes a call and never resends automatically; explicit new turn starts a fresh budget", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const events = [];
  page.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
    const wire = JSON.parse(String(payload)); if (wire.kind === "turn") events.push(wire.event);
  }));
  await page.reload(); await chooseModel(page); await setLimit(page, 1);
  fixture.requestCommands({ name: "UnavailableTool", args: {} });
  await page.locator("#prompt").fill("Unavailable tool"); await page.locator("#send").click();
  await live(page);
  assert.equal(fixture.exchanges.length, 2);
  assert.ok(!fixture.exchanges[1].tools?.length);
  assert.equal(events.find(event => event.kind === "output")?.outcome, "failed");
  assert.equal(events.filter(event => event.kind === "permission").length, 0);
  await finish(page, fixture);
  assert.equal(fixture.exchanges.length, 2);
  fixture.requestCommands({ target_directory: "/" });
  await page.locator("#prompt").fill("Inspect destination explicitly"); await page.locator("#send").click();
  await page.getByRole("button", { name: "Allow once", exact: true }).click();
  await live(page); assert.equal(fixture.exchanges.length, 4);
  await finish(page, fixture); await desktop.close(true);
});

