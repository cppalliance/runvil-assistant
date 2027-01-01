import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 75000 };
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer", "previewFile"].includes(command.kind));

// Ordinary webview scenarios never open a native chooser. The invalid-argument
// probe must prove interception before any Save gesture is allowed.
async function interceptSaves(page) {
  await page.evaluate(async () => {
    const original = window.fetch;
    window.fileSaves = [];
    window.saveOutcome = "noSelection";
    window.holdSave = false;
    const response = kind => kind === "unconfirmed"
      ? new Response("Lost save reply", { headers: { "Tauri-Response": "error" } })
      : new Response(JSON.stringify({ kind }), { headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } });
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.fileSaves.push(JSON.parse(request.body));
      if (window.holdSave) return new Promise(resolve => { window.finishFileSave = kind => resolve(response(kind)); });
      return Promise.resolve(response(window.saveOutcome));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (window.fileSaves.length !== 1 || window.fileSaves[0].text !== null) throw Error("Save interception failed; no chooser gestures are safe");
    window.fileSaves = [];
  });
}

async function save(page) {
  await page.locator("#file-options").click();
  await page.getByRole("menuitem", { name: "Save a copy…", exact: true }).click();
}

test("save exact attachment snapshots, recover explicitly and discard stale feedback without changing the draft", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await interceptSaves(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  const text = "# Original snapshot\r\n\nSAVE_NEEDLE α🙂\n```js\nexact();\n```\n";
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  await prompt.fill("Keep the unsent draft and selection");
  await page.locator("#source").setInputFiles([
    { name: "note.md", mimeType: "text/markdown", buffer: Buffer.from(text) },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("Other snapshot") },
  ]);
  await prompt.evaluate(node => node.setSelectionRange(5, 12, "backward"));
  const draft = await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  await page.getByRole("button", { name: "Open file note.md", exact: true }).click();
  assert.ok(await panel.locator("#file-preview").isVisible());
  await page.keyboard.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in file" });
  await find.fill("SAVE_NEEDLE"); await find.press("Escape");
  await save(page);
  const notice = page.locator(".toast").filter({ hasText: /save|saved|Saving/ });
  await notice.getByText("No file was selected; nothing was saved.", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.fileSaves), [{ text, suggestedName: "note.md" }]);
  await page.evaluate(() => { window.saveOutcome = "writeFailed"; });
  await notice.getByRole("button", { name: "Save again…" }).click();
  await notice.getByText(/Choose a writable destination/).waitFor();
  await page.evaluate(() => { window.saveOutcome = "unconfirmed"; });
  await notice.getByRole("button", { name: "Save again…" }).click();
  await notice.getByText(/Check the chosen file before saving again/).waitFor();
  await page.evaluate(() => { window.holdSave = true; });
  await notice.getByRole("button", { name: "Save again…" }).click();
  await page.waitForFunction(() => window.fileSaves.length === 4);
  await page.getByRole("button", { name: "Open file other.txt", exact: true }).click();
  await panel.getByRole("tab", { name: "note.md", exact: true }).click();
  await page.evaluate(() => { window.holdSave = false; window.finishFileSave("saved"); });
  assert.ok(await notice.isHidden(), "A→B→A cannot publish the earlier save result");
  await page.evaluate(() => { window.saveOutcome = "saved"; });
  await save(page); await notice.getByText("Copy saved.", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.fileSaves), Array(5).fill({ text, suggestedName: "note.md" }));

  await page.setViewportSize({ width: 390, height: 758 });
  await page.evaluate(() => { window.saveOutcome = "writeFailed"; });
  await save(page); await notice.getByText(/Choose a writable destination/).waitFor();
  const bounds = await notice.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-save-narrow.png"), scale: "css" });
  await page.evaluate(() => { navigator.clipboard.writeText = async value => { window.copiedFile = value; }; });
  await page.locator("#file-options").click();
  await page.getByRole("menuitem", { name: "Copy file contents", exact: true }).click();
  assert.ok(await notice.isHidden()); assert.equal(await page.evaluate(() => window.copiedFile), text);
  while (await panel.isVisible()) await panel.getByRole("button", { name: "Close tab", exact: true }).click();
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), draft);
  assert.equal(await page.locator("#selected .open-file").count(), 2);
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.getByRole("button", { name: "Open file note.md", exact: true }).click();
  await page.evaluate(() => { window.holdSave = true; });
  await save(page); await page.waitForFunction(() => window.fileSaves.length === 7);
  await page.locator("#create").click(); await prompt.fill("Newer chat draft");
  await page.evaluate(() => { window.holdSave = false; window.finishFileSave("saved"); });
  assert.ok(await panel.isHidden()); assert.ok(await notice.isHidden());
  assert.equal(await prompt.inputValue(), "Newer chat draft");
  assert.deepEqual(await page.evaluate(() => window.fileSaves.at(-1)), { text, suggestedName: "note.md" });
  assert.deepEqual(consequential(commands), []); assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("code and public tool-output saves use their original independent snapshots and never dispatch work", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [], outputs = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "turn" && event.event.kind === "output") outputs.push(event.event.text);
      client.send(frame);
    });
  });
  await page.reload(); await chooseModel(page); await interceptSaves(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  await page.locator("#source").setInputFiles({ name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("Exact public tool output α\n") });
  fixture.requestCommands({ path: "/report.txt", offset: 1, limit: 20 });
  await prompt.fill("Read /report.txt and show examples"); await page.locator("#send").click();
  await page.locator(".approval").getByRole("button", { name: "Allow once", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const first = "first('α');  \n\tkeep();", second = "second('🙂');";
  fixture.finish("\n\n```js\n" + first + "\n```\n\n```js\n" + second + "\n```");
  await page.locator(".answer-actions").waitFor();
  await prompt.fill("Keep the next draft");
  const baseline = consequential(commands).length, requests = fixture.exchanges.length;
  await page.evaluate(() => { window.saveOutcome = "saved"; });
  const code = page.getByRole("button", { name: "View code in Files", exact: true });
  const saveDone = async () => {
    await save(page);
    await page.locator(".toast").filter({ hasText: /save|saved|Saving/ }).getByText("Copy saved.", { exact: true }).waitFor();
  };
  await code.nth(0).click(); await saveDone();
  await code.nth(1).click(); await saveDone();
  const tabs = panel.getByRole("tab", { name: "Code (js)", exact: true });
  assert.equal(await tabs.count(), 2);
  await tabs.nth(0).click(); await saveDone();
  const article = page.locator("#transcript article").first();
  for (const selector of ["details.history", ".tool-group", ".tool-group > details"]) {
    const group = article.locator(selector).first();
    if (!await group.evaluate(node => node.open)) await group.locator(":scope > summary").click();
  }
  await article.getByRole("button", { name: "View output in Files", exact: true }).first().click();
  await saveDone();
  const saves = await page.evaluate(() => window.fileSaves);
  assert.deepEqual(saves.map(copy => copy.text), [first, second, first, outputs[0]]);
  assert.deepEqual(saves.map(copy => copy.suggestedName), ["Code (js)", "Code (js)", "Code (js)", "Read output (1)"]);
  assert.equal(await prompt.inputValue(), "Keep the next draft");
  assert.equal(consequential(commands).length, baseline); assert.equal(fixture.exchanges.length, requests);
  await desktop.close(true);
});
