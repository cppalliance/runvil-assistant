import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 100000 };
const row = (page, title) => page.locator("nav .chat").filter({ hasText: title });
const unread = async (page, title, expected) => {
  await page.waitForFunction(({ title, expected }) => [...document.querySelectorAll("nav .chat")]
    .some(node => node.textContent === title && node.classList.contains("unread") === expected), { title, expected });
};
const mark = async (page, title, operation) => {
  await row(page, title).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Mark as " + operation, exact: true }).click();
  await page.locator("#read-state-notice").getByText(/1 saved, 0 changed or skipped, 0 not confirmed/).waitFor();
  await page.locator("#read-state-notice").getByRole("button", { name: "Dismiss read-state notice", exact: true }).click();
};
const snapshot = prompt => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
const watchReads = (page, writes) => page.on("websocket", socket => socket.on("framesent", ({ payload }) => {
  const command = JSON.parse(String(payload)); if (command.kind === "setReadState") writes.push(command);
}));
const settled = async page => {
  await page.waitForFunction(() => document.querySelector("#connection").textContent === ""
    && ![...document.querySelectorAll("nav .chat")].some(node => node.getAttribute("aria-description")?.includes("Saving read state")));
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
};
async function measureFocus(page, t) {
  const result = await page.evaluate(async () => {
    const native = async command => {
      try { return await window.__TAURI_INTERNALS__.invoke("plugin:window|" + command, { label: "main" }); }
      catch { return "unavailable"; }
    };
    return { documentFocused: document.hasFocus(), visibility: document.visibilityState,
      nativeVisible: await native("is_visible"), nativeFocused: await native("is_focused") };
  });
  t.diagnostic("Hidden harness focus evidence: " + JSON.stringify(result));
  assert.equal(result.documentFocused, true); assert.equal(result.visibility, "visible");
}

test("manual reminders survive restart and new live completion; deliberate Activity opening acknowledges only that chat", options, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  const writes = []; watchReads(page, writes); await page.reload();
  await chooseModel(page); await page.locator("#prompt").fill("Remember B"); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await measureFocus(page, t);
  fixture.finish(" original"); await page.locator(".answer-actions").waitFor(); await unread(page, "Remember B", false);
  await page.locator("#create").click(); await page.locator("#prompt").fill("Keep draft A");
  await mark(page, "Remember B", "unread"); await unread(page, "Remember B", true);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep draft A");
  await desktop.close(true); desktop = await launch(); page = desktop.page;
  watchReads(page, writes); const beforeRestore = writes.length; await page.reload();
  await unread(page, "Remember B", true);
  await settled(page); assert.equal(writes.length, beforeRestore, "Restored history cannot acknowledge a reminder");
  assert.equal(await page.locator("#prompt").inputValue(), "Keep draft A");
  await page.locator("#activity-toggle").click();
  await page.locator("#activity-overview li button").filter({ hasText: "Remember B" }).click();
  await unread(page, "Remember B", false);
  await mark(page, "Remember B", "unread");
  const beforeCompletion = writes.length;
  await page.locator("#prompt").fill("A new turn does not clear my reminder"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await unread(page, "Remember B", true);
  fixture.finish(" subsequent"); await page.getByText("Hello subsequent", { exact: true }).waitFor();
  await unread(page, "Remember B", true); await settled(page);
  assert.equal(writes.length, beforeCompletion, "A new live completion cannot acknowledge a manual reminder");
  await page.reload();
  await row(page, "Remember B").and(page.locator('[aria-current="page"]')).waitFor();
  await unread(page, "Remember B", true);
  await settled(page); assert.equal(writes.length, beforeCompletion, "Restoring the selected chat cannot send a read");
  await row(page, "Remember B").click(); await unread(page, "Remember B", false);
  assert.equal(fixture.exchanges.length, 2); await desktop.close(true);
});

test("a lost read receipt can reconnect without discarding a rich draft or replaying a pending approval", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [], approvals = [];
  let loseNext = false, latest, makeUnavailable, connections = 0;
  await page.routeWebSocket("**/socket", client => {
    connections++;
    const server = client.connectToServer();
    let suppressReceipt = false;
    makeUnavailable = thread => client.send(JSON.stringify({ kind: "readStates", snapshot: { states: latest.states.map(state =>
      state.thread === thread ? { kind: "unavailable", thread } : state) } }));
    client.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "setReadState" && loseNext) { loseNext = false; suppressReceipt = true; }
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "ready") latest = event.readStates;
      if (event.kind === "readStates") latest = event.snapshot;
      if (event.kind === "turn" && event.event.kind === "permission") approvals.push(event);
      if (suppressReceipt && ["readStates", "readStateResult"].includes(event.kind)) return;
      client.send(frame);
    });
  });
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), selected = page.locator("#selected"), retry = page.locator("#retry");
  await prompt.fill("Background reminder"); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done"); await page.locator(".answer-actions").waitFor(); await unread(page, "Background reminder", false);
  await page.locator("#create").click(); await chooseModel(page);
  const attach = (name, text) => page.locator("#source").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await attach("review.txt", "Review this exact file");
  fixture.requestCommands({ path: "/review.txt" });
  await prompt.fill("Keep this approval"); await page.locator("#send").click();
  await page.locator(".approval").getByRole("button", { name: "Deny", exact: true }).waitFor();
  const permission = approvals.at(-1);
  await attach("private.txt", "Private quoted passage");
  await selected.getByRole("button", { name: "Open file private.txt", exact: true }).click();
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  await source.click({ position: { x: 8, y: 8 } });
  await source.evaluate(pre => window.getSelection().setBaseAndExtent(pre.firstChild, 0, pre.firstChild, pre.textContent.length));
  await page.locator("#add-quote").click(); await panel.getByRole("textbox", { name: "Note", exact: true }).press("Enter");
  await page.locator("#toggle-panel").click();
  const picker = page.getByRole("dialog", { name: "Plugins for this chat" });
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  await picker.getByRole("button", { name: "None", exact: true }).click(); await page.keyboard.press("Escape");
  await prompt.fill("Keep my unsent follow-up"); await prompt.evaluate(node => node.setSelectionRange(2, 9, "backward"));
  const draft = await snapshot(prompt), quotes = await page.locator("#quotes").textContent();
  const previousReads = commands.filter(command => command.kind === "setReadState").length;
  loseNext = true;
  await row(page, "Background reminder").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
  await page.locator("#read-state-notice").getByText(/saving/).waitFor();
  await retry.waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Dismiss read-state notice", exact: true }).click();
  assert.ok(await retry.isVisible());
  const reconnects = connections;
  await retry.click();
  await page.waitForFunction(() => document.querySelector("#retry").hidden && document.querySelector("#connection").textContent === "");
  assert.ok(connections > reconnects);
  await unread(page, "Background reminder", true);
  assert.deepEqual(await snapshot(prompt), draft); assert.equal(await page.locator("#quotes").textContent(), quotes);
  assert.ok(await selected.getByText("private.txt", { exact: true }).isVisible());
  assert.deepEqual(approvals.at(-1).key, permission.key); assert.equal(approvals.at(-1).event.request, permission.event.request);
  assert.equal(commands.filter(command => command.kind === "setReadState").length, previousReads + 1);
  assert.equal(commands.filter(command => command.kind === "decide").length, 0); assert.equal(fixture.exchanges.length, 2);
  const reminder = commands.findLast(command => command.kind === "setReadState").thread;
  makeUnavailable(reminder); await retry.waitFor();
  assert.ok(await row(page, "Background reminder").evaluate(node => node.classList.contains("unread")));
  await retry.click(); await page.waitForFunction(() => document.querySelector("#retry").hidden && document.querySelector("#connection").textContent === "");
  assert.deepEqual(await snapshot(prompt), draft);
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  assert.equal(await picker.getByRole("checkbox", { checked: true }).count(), 0); await page.keyboard.press("Escape");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../read-state-recovered.png"), scale: "css" });
  await page.locator(".approval").getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor(); fixture.finish(" denied");
  await page.locator(".answer-actions").waitFor(); await desktop.close(true);
});

test("full Files and modal dialogs keep live results unread; revealing the chat does not manufacture a read", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const writes = []; watchReads(page, writes); await page.reload();
  await chooseModel(page); const prompt = page.locator("#prompt");
  await prompt.fill("Occluded result"); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await measureFocus(page, t);
  await page.locator("#toggle-panel").click(); await page.locator("#files-full-view").click();
  assert.ok(await page.locator("main").evaluate(node => node.inert));
  const beforeFiles = writes.length;
  fixture.finish(" behind Files"); await unread(page, "Occluded result", true); await settled(page);
  assert.equal(writes.length, beforeFiles);
  await page.keyboard.press("Control+Alt+b"); await page.locator("#file-viewer").waitFor({ state: "hidden" });
  await unread(page, "Occluded result", true); await settled(page); assert.equal(writes.length, beforeFiles);
  await row(page, "Occluded result").click(); await unread(page, "Occluded result", false);
  await prompt.fill("Finish with Activity open"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const beforeModal = writes.length;
  await page.locator("#activity-toggle").click(); fixture.finish(" behind a modal");
  await page.locator("#activity-overview li button").filter({ hasText: "Occluded result" }).getByText("Completed · Unread", { exact: true }).waitFor();
  await settled(page); assert.equal(writes.length, beforeModal);
  await page.keyboard.press("Escape"); await unread(page, "Occluded result", true);
  await settled(page); assert.equal(writes.length, beforeModal);
  await page.setViewportSize({ width: 390, height: 700 });
  await prompt.focus(); await page.keyboard.press("Control+Shift+u");
  await page.locator("#read-state-notice").getByText(/1 saved, 0 changed or skipped, 0 not confirmed/).waitFor();
  assert.equal(writes.length, beforeModal + 1); assert.equal(writes.at(-1).operation, "unread");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../read-state-narrow.png"), scale: "css" });
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await desktop.close(true);
});
