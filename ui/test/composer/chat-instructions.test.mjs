import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdir, readFile, rename, rmdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const dialog = page => page.getByRole("dialog", { name: "Chat instructions", exact: true });
const guidance = page => dialog(page).getByRole("textbox", { name: "Instructions", exact: true });
const shown = page => page.locator("#chat-instructions-value").textContent();
async function open(page) { await page.getByTitle("Chat instructions", { exact: true }).click(); }
async function apply(page, value) {
  await open(page); await guidance(page).fill(value);
  await dialog(page).getByRole("button", { name: "Apply", exact: true }).click();
  await dialog(page).waitFor({ state: "hidden" });
}
const live = page => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
async function finish(page, fixture, text = " done") {
  fixture.finish(text); await page.waitForFunction(() => !document.querySelector("#send.stop"));
}
async function until(predicate) {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await delay(25); }
  assert.fail("Expected fixture state did not arrive");
}
async function saved(path, predicate) {
  await until(async () => {
    const value = await readFile(path, "utf8").then(JSON.parse).catch(() => null);
    return value && predicate(value);
  });
  return JSON.parse(await readFile(path, "utf8"));
}

test("chat instructions preserve rich drafts and native Undo on Apply/Cancel, support multiline text and contain held keys", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await chooseModel(page);
  const editor = page.getByRole("textbox", { name: "Message", exact: true });
  await editor.fill("Rich draft"); await editor.press("End"); await page.keyboard.type("Z");
  await page.locator("#source").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Keep attachment") });
  await page.locator("#selected").getByText("note.txt", { exact: true }).waitFor();
  await editor.evaluate(node => node.setSelectionRange(2, 7, "backward"));
  const selection = await editor.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]);
  await open(page);
  await guidance(page).fill("First line"); await guidance(page).press("End"); await guidance(page).press("Enter");
  await page.keyboard.type("Second line"); assert.equal(await guidance(page).inputValue(), "First line\nSecond line");
  await guidance(page).fill("🦊".repeat(16385));
  await dialog(page).getByRole("button", { name: "Apply", exact: true }).click();
  assert.equal(await guidance(page).getAttribute("aria-invalid"), "true"); assert.equal(await shown(page), "None");
  await guidance(page).fill(""); await page.keyboard.type("Concise\nInclude verification results");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "chat-instructions-wide.png"), scale: "css" });
  await dialog(page).getByRole("button", { name: "Apply", exact: true }).focus();
  await page.keyboard.down("Enter"); await dialog(page).waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await shown(page), "Set"); assert.equal(await editor.inputValue(), "Rich draftZ");
  assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]), selection);
  await editor.focus(); await editor.press("Control+z"); assert.equal(await editor.inputValue(), "Rich draft");
  await editor.press("Control+End"); await page.keyboard.type("X");
  await open(page); await guidance(page).fill(""); await page.keyboard.type("Discard this");
  await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await editor.focus(); await editor.press("Control+z"); assert.equal(await editor.inputValue(), "Rich draft");
  await open(page); await dialog(page).getByRole("button", { name: "Clear text", exact: true }).click();
  assert.equal(await shown(page), "Set");
  await page.keyboard.down("Escape"); await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.equal(await shown(page), "Set");
  await page.setViewportSize({ width: 390, height: 700 }); await open(page);
  for (const control of [guidance(page), ...["Clear text", "Cancel", "Apply"].map(name => dialog(page).getByRole("button", { name, exact: true }))]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 700, JSON.stringify(box));
  }
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "chat-instructions-narrow.png"), scale: "css" });
  await dialog(page).getByRole("button", { name: "Clear text", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Apply", exact: true }).click();
  assert.equal(await shown(page), "None");
  assert.ok(await page.locator("#selected").getByText("note.txt", { exact: true }).isVisible());
  assert.equal(fixture.exchanges.length, 0);
  assert.deepEqual(commands.filter(command => ["ask", "askQueued", "steer", "decide", "stop"].includes(command.kind)), []);
  await desktop.close(true);
});

test("running tools and steering keep the original capture; paused queued starts and fresh failed turns use current guidance", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [], events = [];
  page.on("websocket", socket => {
    socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload))));
    socket.on("framereceived", ({ payload }) => events.push(JSON.parse(String(payload))));
  });
  await page.reload(); await chooseModel(page); await apply(page, "Capture A — concise");
  fixture.requestCommands({ path: "/chat-instruction-fixture.txt" });
  const editor = page.locator("#prompt"), queue = page.getByRole("region", { name: "Queued messages" });
  await editor.fill("First captured turn"); await editor.press("Enter");
  await page.getByRole("button", { name: "Deny", exact: true }).waitFor();
  await apply(page, "Capture B — verification");
  await editor.fill("Steer this running turn"); await editor.press("Control+Enter");
  await queue.getByRole("button", { name: "Steer", exact: true }).click();
  await editor.fill("Queued later turn"); await editor.press("Control+Enter");
  await editor.fill("Retained rich draft");
  await page.getByRole("button", { name: "Deny", exact: true }).click(); await live(page);
  await until(() => events.some(event => event.kind === "turn" && event.event.kind === "steered"));
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  assert.equal(commands.find(command => command.kind === "ask").chatInstructions, "Capture A — concise");
  assert.ok(JSON.stringify(fixture.exchanges[1].messages).includes("Capture A — concise"));
  assert.ok(!JSON.stringify(fixture.exchanges[1].messages).includes("Capture B — verification"));
  const first = page.locator("article").first().locator(".captured-chat-instructions");
  await first.locator("summary").click(); assert.equal(await first.locator("pre").textContent(), "Capture A — concise");
  await finish(page, fixture);
  await apply(page, "Capture C — chosen queued version");
  await queue.getByRole("button", { name: "Resume", exact: true }).click(); await live(page);
  assert.equal(commands.find(command => command.kind === "askQueued").input.chatInstructions, "Capture C — chosen queued version");
  assert.equal(await editor.inputValue(), "Retained rich draft");
  await apply(page, ""); assert.equal(await shown(page), "None");
  await finish(page, fixture);
  assert.equal(await first.locator("pre").textContent(), "Capture A — concise");
  await apply(page, "Failed capture D"); fixture.fail(403, "private fixture");
  await editor.fill("Failed captured turn"); await editor.press("Enter");
  await page.getByText(/provider denied access/).waitFor();
  const failed = page.locator("article").last().locator(".captured-chat-instructions");
  await failed.locator("summary").click(); assert.equal(await failed.locator("pre").textContent(), "Failed capture D");
  await apply(page, ""); await editor.fill("Fresh explicit turn after failure"); await editor.press("Enter"); await live(page);
  assert.equal(commands.filter(command => command.kind === "ask").at(-1).chatInstructions, null);
  assert.equal(await page.locator("article").last().locator(".captured-chat-instructions").count(), 0);
  await finish(page, fixture); await desktop.close(true);
});

test("instruction-only drafts persist; failed clear survives same-window reconnect and Retry, then restart never revives history", options, async t => {
  const { profile, fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  const path = join(profile, "state", "drafts.json");
  await apply(page, "Instruction-only preference");
  assert.equal(await page.locator("#prompt").inputValue(), "");
  await saved(path, value => (value.items ?? []).some(item => item.chatInstructions === "Instruction-only preference" && item.text === ""));
  await desktop.close(true); desktop = await launch(); page = desktop.page;
  assert.equal(await shown(page), "Set"); await open(page);
  assert.equal(await guidance(page).inputValue(), "Instruction-only preference");
  await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
  let client, server, blocked = false;
  const commands = [];
  await page.routeWebSocket("**/socket", connection => {
    if (blocked) return connection.close();
    client = connection; server = connection.connectToServer(); const peer = server;
    connection.onMessage(frame => { commands.push(JSON.parse(frame)); peer.send(frame); });
    peer.onMessage(frame => connection.send(frame));
  });
  await page.reload(); await chooseModel(page);
  await page.locator("#prompt").fill("Historical instruction owner"); await page.locator("#prompt").press("Enter");
  await live(page); await finish(page, fixture);
  await saved(path, value => (value.chatSettings ?? []).some(item => item.chatInstructions === "Instruction-only preference"));
  await page.locator("#prompt").fill("Draft survives failed preference save");
  await rename(path, path + ".before"); await mkdir(path);
  await apply(page, "Unsaved replacement");
  await page.locator("#draft-warning").getByText(/Couldn’t save drafts/).waitFor();
  await apply(page, ""); assert.equal(await shown(page), "None");
  await open(page); await guidance(page).fill("Buffered, never applied");
  blocked = true; await Promise.all([client.close(), server.close()]);
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "Disconnected");
  assert.equal(await guidance(page).inputValue(), "Buffered, never applied");
  assert.equal(await page.locator("#prompt").inputValue(), "Draft survives failed preference save");
  await rmdir(path); await rename(path + ".before", path);
  blocked = false;
  // The dialog remains open; use the existing reconnect action without moving its editor.
  await page.getByRole("button", { name: "Reconnect", exact: true }).evaluate(node => node.click());
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  assert.equal(await guidance(page).inputValue(), "Buffered, never applied");
  await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await shown(page), "None");
  const effects = commands.filter(command => ["ask", "askQueued", "steer", "stop", "decide"].includes(command.kind)).length;
  await page.keyboard.press("Control+Comma");
  await page.getByRole("button", { name: "Retry saving", exact: true }).click();
  await page.getByRole("button", { name: "Close settings", exact: true }).click();
  await saved(path, value => !(value.chatSettings ?? []).some(item => item.chatInstructions));
  assert.equal(commands.filter(command => ["ask", "askQueued", "steer", "stop", "decide"].includes(command.kind)).length, effects);
  await desktop.close(true); desktop = await launch(); page = desktop.page;
  await page.getByRole("button", { name: "Historical instruction owner", exact: true }).click();
  assert.equal(await shown(page), "None");
  const capture = page.locator(".captured-chat-instructions"); await capture.locator("summary").click();
  assert.equal(await capture.locator("pre").textContent(), "Instruction-only preference");
  assert.equal(await page.locator("#prompt").inputValue(), "Draft survives failed preference save");
  assert.equal(fixture.exchanges.length, 1); await desktop.close(true);
});
