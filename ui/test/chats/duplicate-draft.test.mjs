import assert from "node:assert/strict";
import { mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { session, savedState, chooseModel } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const title = "Duplicate unsent draft";
const online = page => page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
const item = page => page.getByRole("menuitem", { name: title, exact: true });
const count = page => page.locator("nav .chat").count();

async function fileMenu(page) {
  await page.locator("#menus").getByRole("button", { name: "File", exact: true }).click();
  return item(page);
}
async function duplicate(page, palette = false) {
  const previous = await count(page);
  if (palette) {
    await page.keyboard.press("Control+Shift+P");
    await page.getByRole("dialog", { name: "Search" }).getByRole("combobox", { name: "Search commands" }).fill(title);
    await page.getByRole("option", { name: title, exact: true }).click();
  } else await (await fileMenu(page)).click();
  await page.waitForFunction(expected => document.querySelectorAll("nav .chat").length === expected, previous + 1);
  await page.locator("#duplicate-draft-notice").getByText("Draft duplicated. Nothing has been sent.", { exact: true }).waitFor();
}
async function observe(page) {
  const commands = [], approvals = [];
  const saves = [];
  let client, server, blocked = false, holdHistory = false, heldHistory;
  let failFirstSave = false, holdSaves = false, retrying = false, latestText;
  const heldSave = Promise.withResolvers(), retriedSave = Promise.withResolvers();
  const historyHeld = Promise.withResolvers();
  await page.routeWebSocket("**/socket", connection => {
    if (blocked) return connection.close();
    client = connection; server = connection.connectToServer(); const peer = server;
    connection.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "remember") {
        saves.push({ kind: holdSaves ? "held" : "forwarded", texts: command.drafts.items.map(item => item.text) });
        if (holdSaves) {
          if (command.drafts.items.some(item => item.text === latestText)) heldSave.resolve(command);
          return;
        }
        if (failFirstSave) { failFirstSave = false; holdSaves = true; }
        if (retrying) retriedSave.resolve(command);
      }
      if (command.kind === "listMcpServers") {
        connection.send(JSON.stringify({ kind: "mcpServers", id: command.id, servers: [{ name: "staged-server", configurationError: false }] }));
      } else if (command.kind === "inspect") {
        connection.send(JSON.stringify({ kind: "levels", model: command.model, levels: ["low", "high"] }));
      } else peer.send(frame);
    });
    peer.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "storage") saves.push(event);
      if (event.kind === "turn" && event.event.kind === "permission") approvals.push(event);
      if (holdHistory && event.kind === "historyComplete") { heldHistory = frame; historyHeld.resolve(); return; }
      connection.send(frame);
    });
  });
  await page.reload(); await online(page);
  return {
    commands, approvals, saves,
    async offline() { blocked = true; await Promise.all([client.close(), server.close()]); },
    reconnect() { blocked = false; },
    failNextSave(text) { latestText = text; failFirstSave = true; return heldSave.promise; },
    retrySave() { holdSaves = false; retrying = true; return retriedSave.promise; },
    holdHistory() { holdHistory = true; return historyHeld.promise; },
    releaseHistory() { assert.ok(heldHistory); holdHistory = false; client.send(heldHistory); heldHistory = undefined; },
  };
}

test("duplicate rich input for model comparison while another chat's approval stays untouched", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project"), instructions = "# Reviewed instructions\nUse violet markers.\n";
  await mkdir(root); await mkdir(join(profile, "state"));
  await writeFile(join(root, "AGENTS.md"), instructions);
  await writeFile(join(root, "approval.txt"), "Private approval bytes");
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }], selected: 0,
    items: [{ text: "Pending review", project: "project", model: "openrouter/vendor/fixture" },
      { text: "Compare models", project: "project", model: "openrouter/vendor/fixture" }],
  })));
  const desktop = await launch(), { page } = desktop, wire = await observe(page);
  const prompt = page.locator("#prompt"), selected = page.locator("#selected");
  fixture.requestCommands({ path: "/project/approval.txt" });
  await page.locator("#send").click(); await page.locator(".approval").waitFor();
  const approval = structuredClone(wire.approvals[0]);
  await page.locator("nav .chat").filter({ hasText: "Compare models" }).click();
  const panel = page.locator("#file-viewer");
  await page.locator("#toggle-panel").click();
  await panel.getByRole("treeitem", { name: "AGENTS.md", exact: true }).click();
  await panel.locator("#file-options").click(); await panel.locator("#rich-preview").click();
  const source = panel.locator("#file-source"); await source.waitFor();
  await source.click({ position: { x: 8, y: 8 } });
  await source.evaluate(pre => window.getSelection().setBaseAndExtent(pre.firstChild, 0, pre.firstChild, pre.textContent.length));
  await page.locator("#add-quote").click();
  await panel.getByRole("textbox", { name: "Note", exact: true }).press("Enter");
  await panel.locator("#file-options").click();
  await panel.getByRole("menuitem", { name: "Use for this turn", exact: true }).click();
  await page.locator("#project-instructions").getByText("AGENTS.md").waitFor();
  await writeFile(join(root, "AGENTS.md"), "Host file changed after review");
  if (await panel.isVisible()) await page.locator("#toggle-panel").click();
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "staged-server", exact: true }).click();
  await page.locator("#effort").selectOption("high");
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  await page.getByRole("dialog", { name: "Plugins for this chat" }).getByRole("button", { name: "None", exact: true }).click();
  await page.keyboard.press("Escape");
  const png = await page.screenshot({ scale: "css", clip: { x: 0, y: 0, width: 80, height: 60 } });
  const jpeg = await page.screenshot({ scale: "css", type: "jpeg", clip: { x: 0, y: 0, width: 90, height: 70 } });
  const text = "  Compare models\nKeep this exact prompt  ", large = "Loaded file bytes\n".repeat(5000);
  await prompt.fill(text);
  await page.locator("#source").setInputFiles([
    { name: "before.png", mimeType: "image/png", buffer: png },
    { name: "after.jpg", mimeType: "image/jpeg", buffer: jpeg },
    { name: "context.txt", mimeType: "text/plain", buffer: Buffer.from(large) },
  ]);
  await selected.getByText("On request", { exact: true }).waitFor();
  const urls = await selected.locator("img").evaluateAll(images => images.map(image => image.src));
  const before = consequential(wire.commands).length, beforeCount = await count(page);
  assert.ok(await page.locator("#current").isHidden(), "The ordinary unnamed draft has no current-chat menu");
  await duplicate(page);
  assert.equal(await count(page), beforeCount + 1);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node]),
    [text, text.length, text.length, true]);
  assert.deepEqual(await selected.locator("img").evaluateAll(images => images.map(image => image.src)), urls);
  assert.equal(await page.locator("#effort").inputValue(), "high");
  assert.ok(await page.locator("#mcp-selected").isVisible());
  assert.ok(await page.locator("#project-instructions").isVisible());
  assert.ok(await page.locator("#quotes").isVisible());
  assert.equal(consequential(wire.commands).length, before); assert.deepEqual(wire.approvals, [approval]);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "duplicate-draft-normal.png"), scale: "css" });
  await page.setViewportSize({ width: 390, height: 740 });
  const notice = await page.locator("#duplicate-draft-notice").boundingBox();
  assert.ok(notice && notice.x >= 0 && notice.x + notice.width <= 391);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "duplicate-draft-narrow.png"), scale: "css" });
  await page.setViewportSize({ width: 1121, height: 800 });
  await selected.getByRole("button", { name: "after.jpg", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move image earlier", exact: true }).click();
  await page.locator("#remove-mcp").click();
  await page.getByTitle("Select model").click();
  await page.getByRole("textbox", { name: "Runvil model" }).fill("openrouter/other/model");
  await page.getByRole("button", { name: "Use model" }).click();
  assert.equal(await page.locator("#effort").inputValue(), "");
  await prompt.fill("Copy model comparison");
  await page.locator("#send").click(); await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const copyInput = wire.commands.filter(command => command.kind === "ask").at(-1);
  assert.deepEqual(copyInput.files.map(file => file.kind), ["image", "image", "toolFile"]);
  assert.deepEqual(copyInput.files.slice(0, 2).map(file => file.data), urls.toReversed());
  assert.equal(copyInput.files[2].text, large); assert.deepEqual(copyInput.instructions, { path: "/project/AGENTS.md", text: instructions });
  assert.deepEqual(copyInput.plugins, []); assert.equal(copyInput.effort, null); assert.equal(copyInput.model, "openrouter/other/model");
  fixture.finish(" copy"); await page.locator(".answer-actions").waitFor();
  await page.locator("nav .chat").filter({ hasText: "Compare models" }).click();
  assert.equal(await prompt.inputValue(), text); assert.equal(await page.locator("#effort").inputValue(), "high");
  assert.deepEqual(await selected.locator("img").evaluateAll(images => images.map(image => image.src)), urls);
  assert.ok(await page.locator("#mcp-selected").isVisible()); await page.locator("#remove-mcp").click();
  // The local fixture advertises levels for the preservation check, while its
  // actual provider accepts Default. This explicit change belongs to A.
  await page.locator("#effort").selectOption("");
  await page.locator("#send").click(); await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const original = wire.commands.filter(command => command.kind === "ask").at(-1);
  assert.notEqual(original.thread, copyInput.thread); assert.equal(original.prompt, text);
  assert.equal(original.model, "openrouter/vendor/fixture"); assert.equal(original.effort, null);
  assert.deepEqual(original.files.slice(0, 2).map(file => file.data), urls);
  assert.deepEqual(original.quotes, copyInput.quotes); assert.deepEqual(original.instructions, copyInput.instructions);
  fixture.finish(" original"); await page.locator(".answer-actions").waitFor();
  await page.locator("nav .chat.running").click(); await page.locator(".approval").waitFor();
  assert.deepEqual(wire.approvals, [approval]);
  assert.equal(wire.commands.filter(command => command.kind === "decide").length, 0);
  await desktop.close(true);
});

test("File and palette reject stale actions and held Enter makes one unsent copy", options, async t => {
  const { launch } = await session(t), desktop = await launch(), { page } = desktop, wire = await observe(page);
  await chooseModel(page); const prompt = page.locator("#prompt"); await prompt.fill("Original A");
  await (await fileMenu(page)).evaluate(node => { window.oldDuplicate = node.onclick; });
  await page.keyboard.press("Escape"); await page.locator("#create").click(); await prompt.fill("Other B");
  const before = await count(page);
  await page.evaluate(() => window.oldDuplicate()); assert.equal(await count(page), before); assert.equal(await prompt.inputValue(), "Other B");
  await duplicate(page, true); assert.equal(await count(page), before + 1);
  for (const palette of [false, true]) {
    await prompt.fill(palette ? "Held palette" : "Held File"); const previous = await count(page);
    if (palette) {
      await page.keyboard.press("Control+Shift+P");
      await page.getByRole("dialog", { name: "Search" }).getByRole("combobox", { name: "Search commands" }).fill(title);
    } else await (await fileMenu(page)).focus();
    await page.keyboard.down("Enter");
    await page.waitForFunction(expected => document.querySelectorAll("nav .chat").length === expected, previous + 1);
    await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
    assert.equal(await count(page), previous + 1); assert.ok(await page.locator("#transcript").isHidden());
  }
  assert.deepEqual(consequential(wire.commands), []); await desktop.close(true);
});

test("loading, failure, offline and unsettled history require a fresh invocation; save retry and restart keep eligible text", options, async t => {
  const { profile, launch } = await session(t), desktop = await launch(), { page } = desktop, wire = await observe(page);
  await chooseModel(page); const prompt = page.locator("#prompt"), selected = page.locator("#selected");
  await prompt.fill("Recovery source");
  await page.evaluate(() => {
    window.originalRead = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () { const file = this; return new Promise(resolve => {
      window.finishRead = () => resolve(window.originalRead.call(file));
    }); };
  });
  await page.locator("#source").setInputFiles({ name: "loaded.txt", mimeType: "text/plain", buffer: Buffer.from("Loaded bytes") });
  await selected.getByText("Reading files…", { exact: true }).waitFor();
  assert.ok(await (await fileMenu(page)).isDisabled()); await page.keyboard.press("Escape");
  await page.evaluate(() => { File.prototype.arrayBuffer = window.originalRead; window.finishRead(); });
  await selected.getByText("loaded.txt", { exact: true }).waitFor(); assert.equal(await count(page), 1);
  await page.locator("#source").setInputFiles({ name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from([0]) });
  await selected.getByText("Choose a readable UTF-8 text file.", { exact: true }).waitFor();
  assert.ok(await (await fileMenu(page)).isDisabled()); await page.keyboard.press("Escape");
  await selected.getByRole("button", { name: "Dismiss", exact: true }).click();
  await wire.offline(); await page.waitForFunction(() => document.querySelector("#connection")?.textContent !== "");
  assert.ok(await (await fileMenu(page)).isDisabled()); await page.keyboard.press("Escape");
  wire.reconnect(); await page.getByRole("button", { name: "Reconnect", exact: true }).click(); await online(page);
  assert.equal(await count(page), 1);
  const path = join(profile, "state", "drafts.json");
  await page.waitForFunction(() => document.querySelector("#draft-warning")?.hidden);
  await rename(path, path + ".before"); await mkdir(path);
  // Let the first write fail on disk, then hold later snapshots until Retry.
  const updated = "Recovery source edited after failure", latestSave = wire.failNextSave(updated);
  await duplicate(page, true); assert.equal(await count(page), 2);
  await page.locator("#draft-warning").getByText(/Couldn’t save drafts/).waitFor();
  assert.equal(await prompt.inputValue(), "Recovery source"); assert.ok(await selected.isVisible());
  await prompt.fill(updated);
  const latest = await latestSave;
  await page.keyboard.press("Control+Comma");
  const retry = page.getByRole("button", { name: "Retry saving", exact: true });
  await retry.click({ trial: true });
  await rmdir(path); await rename(path + ".before", path);
  const retried = wire.retrySave();
  await retry.click();
  assert.deepEqual(await retried, latest, "Explicit Retry saves the latest held draft");
  await page.getByRole("button", { name: "Close settings", exact: true }).click();
  await page.locator("#draft-warning").waitFor({ state: "hidden" });
  assert.equal(await count(page), 2);
  let saved;
  for (let attempt = 0; attempt < 100; attempt++) {
    saved = JSON.parse(await readFile(path, "utf8"));
    if (saved.items.some(item => item.text === updated)) break;
    await delay(50);
  }
  assert.equal(saved.items.length, 2);
  assert.ok(saved.items.some(item => item.text === updated), JSON.stringify(wire.saves));
  const pendingHistory = wire.holdHistory(); await page.reload(); await pendingHistory;
  await page.locator("nav .chat").first().waitFor({ state: "attached" });
  assert.equal(await prompt.inputValue(), updated);
  assert.equal(await page.locator("#startup").isVisible(), true);
  assert.equal(await page.locator("#menus").evaluate(node => node.inert), true);
  await page.keyboard.press("Control+Shift+p");
  assert.equal(await page.locator("#switcher").evaluate(node => node.open), false);
  assert.equal(await count(page), 2, "Startup cannot duplicate a restored draft before history settles");
  wire.releaseHistory();
  await online(page);
  assert.equal(await page.locator("#startup").isVisible(), false);
  assert.equal(await count(page), 2); assert.ok(await selected.isHidden());
  assert.ok(await page.locator("#quotes").isHidden()); assert.ok(await page.locator("#project-instructions").isHidden());
  assert.ok(await (await fileMenu(page)).isEnabled()); await page.keyboard.press("Escape");
  assert.deepEqual(consequential(wire.commands), []); await desktop.close(true);
});
