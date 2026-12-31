import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { chooseModel, savedState, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const textFile = name => ({ name, mimeType: "text/plain", buffer: Buffer.from("Snapshot of " + name) });
const removal = page => page.getByRole("button", { name: "Remove all attachments", exact: true });
const undoRemoval = page => page.getByRole("button", { name: "Undo attachment removal", exact: true });
const draft = prompt => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);

test("remove every attachment and Undo preserve rich drafts, later selection and native text undo at normal and narrow widths", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project"), instructions = "Use careful review.";
  await mkdir(root); await writeFile(join(root, "AGENTS.md"), instructions);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }],
    items: [{ text: "Keep this rich draft", project: "project", model: "openrouter/vendor/fixture" }], selected: 0,
  })));
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload();
  const prompt = page.locator("#prompt"), selected = page.locator("#selected"), attach = page.locator("#source");
  const remove = removal(page), undo = undoRemoval(page), panel = page.locator("#file-viewer");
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
  if (await panel.isVisible()) await page.locator("#toggle-panel").click();
  const picker = page.getByRole("dialog", { name: "Plugins for this chat" });
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  await picker.getByRole("button", { name: "None", exact: true }).click(); await page.keyboard.press("Escape");
  const png = await page.screenshot({ scale: "css", clip: { x: 0, y: 0, width: 100, height: 80 } });
  const jpeg = await page.screenshot({ scale: "css", type: "jpeg", clip: { x: 0, y: 0, width: 110, height: 90 } });
  const files = [["before.png", png], ["notes.txt", Buffer.from("Exact attachment snapshot")], ["after.jpg", jpeg]];
  for (const [name, bytes] of files) await writeFile(join(root, name), bytes);
  await attach.setInputFiles(files.map(([name]) => join(root, name))); await remove.waitFor();
  const urls = await selected.locator("img").evaluateAll(images => images.map(image => image.src));
  const order = () => selected.locator(":scope > span").evaluateAll(chips => chips.map(chip =>
    chip.querySelector("img")?.alt ?? chip.querySelector(".open-file")?.textContent));
  assert.deepEqual(await order(), ["before.png", "notes.txt", "after.jpg"]);
  const quotes = await page.locator("#quotes").textContent();
  await remove.evaluate(node => { window.bulkButton = node; });
  await remove.focus();
  await prompt.evaluate(node => node.dispatchEvent(new Event("input", { bubbles: true })));
  assert.ok(await remove.evaluate(node => node === window.bulkButton && document.activeElement === node),
    "An ordinary composer refresh preserves the focused bulk button");
  await prompt.fill("Keep this rich draft"); await prompt.press("Control+End"); await page.keyboard.type("X");
  assert.ok(await remove.evaluate(node => node === window.bulkButton), "Ordinary refresh keeps the same button");
  await prompt.evaluate(node => node.setSelectionRange(2, 8, "backward"));
  const before = await draft(prompt);
  await remove.click(); assert.deepEqual(await draft(prompt), before); assert.ok(await selected.isHidden());
  await prompt.press("Control+End"); await page.keyboard.type("Y");
  await prompt.evaluate(node => node.setSelectionRange(4, 10, "backward"));
  const edited = await draft(prompt);
  await undo.click(); assert.deepEqual(await draft(prompt), edited);
  assert.deepEqual(await selected.locator("img").evaluateAll(images => images.map(image => image.src)), urls);
  assert.deepEqual(await order(), ["before.png", "notes.txt", "after.jpg"]);
  assert.ok(await selected.getByText("notes.txt", { exact: true }).isVisible());
  assert.equal(await page.locator("#quotes").textContent(), quotes);
  assert.ok(await page.locator("#project-instructions").getByText("AGENTS.md").isVisible());
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  assert.equal(await picker.getByRole("checkbox", { checked: true }).count(), 0); await page.keyboard.press("Escape");
  await prompt.focus(); await prompt.press("Control+z"); assert.equal(await prompt.inputValue(), before[0]);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../attachment-remove-all.png"), scale: "css" });
  await page.setViewportSize({ width: 390, height: 700 });
  await remove.scrollIntoViewIfNeeded();
  const box = await remove.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 391);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../attachment-remove-all-narrow.png"), scale: "css" });
  await remove.focus(); await page.keyboard.down("Enter"); await undo.waitFor();
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.ok(await prompt.evaluate(node => document.activeElement === node));
  assert.equal(fixture.exchanges.length, 0);
  await undo.focus(); await page.keyboard.down("Enter"); await remove.waitFor();
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(fixture.exchanges.length, 0);
  await selected.locator(".file").getByRole("button", { name: "Remove attachment", exact: true }).click();
  await undo.waitFor();
  await selected.getByRole("button", { name: "after.jpg", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move image earlier", exact: true }).click();
  assert.ok(await undo.isHidden(), "Reordering expires the shared latest-removal Undo");
  assert.equal(commands.filter(command => ["ask", "askQueued", "steer", "stop", "decide"].includes(command.kind)).length, 0);
  for (const [name, bytes] of files) assert.deepEqual(await readFile(join(root, name)), bytes);
  assert.equal(await readFile(join(root, "AGENTS.md"), "utf8"), instructions);
  await desktop.close(true);
});

test("bulk action hides during loading and failed selection, rejects stale and displaced callbacks, and expires on replacement", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  const attach = page.locator("#source"), selected = page.locator("#selected"), remove = removal(page), undo = undoRemoval(page);
  await page.locator("#prompt").fill("Keep draft");
  await attach.setInputFiles([textFile("a.txt"), textFile("b.txt")]); await remove.waitFor();
  await remove.evaluate(node => {
    window.oldBulk = node.onclick;
    node.remove(); node.onclick();
    document.body.append(node); node.onclick();
    document.querySelector("#selected").append(node);
  });
  assert.equal(await selected.locator(".file").count(), 2); assert.ok(await undo.isHidden());
  await page.evaluate(() => {
    window.readFileBuffer = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      const file = this;
      return new Promise(resolve => { window.finishRead = () => resolve(window.readFileBuffer.call(file)); });
    };
  });
  await attach.setInputFiles(textFile("loading.txt"));
  await selected.getByText("Reading files…", { exact: true }).waitFor(); assert.ok(await remove.isHidden());
  await page.evaluate(() => { window.oldBulk(); File.prototype.arrayBuffer = window.readFileBuffer; window.finishRead(); });
  await selected.getByText("loading.txt", { exact: true }).waitFor(); await remove.waitFor();
  await page.evaluate(() => window.oldBulk()); assert.equal(await selected.locator(".file").count(), 3);
  await attach.setInputFiles({ name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from([0]) });
  await selected.getByText("Choose a readable UTF-8 text file.", { exact: true }).waitFor();
  assert.ok(await remove.isHidden());
  await selected.getByRole("button", { name: "Dismiss", exact: true }).click(); await remove.waitFor();
  await remove.evaluate(node => { window.oldBulk = node.onclick; });
  await remove.click(); await undo.waitFor();
  await page.evaluate(() => window.oldBulk()); assert.ok(await undo.isVisible(), "A rejected stale call preserves valid Undo");
  await attach.setInputFiles([textFile("replacement-a.txt"), textFile("replacement-b.txt")]); await remove.waitFor();
  assert.ok(await undo.isHidden());
  await page.evaluate(() => window.oldBulk()); assert.equal(await selected.locator(".file").count(), 2);
  await remove.evaluate(node => { window.oldBulk = node.onclick; });
  await page.locator("#create").click();
  await attach.setInputFiles([textFile("other-a.txt"), textFile("other-b.txt")]); await remove.waitFor();
  await page.evaluate(() => window.oldBulk()); assert.equal(await selected.locator(".file").count(), 2);
  assert.equal(fixture.exchanges.length, 0); await desktop.close(true);
});

test("bulk Undo expires immediately on send, queue and chat switch; locked drafts disable both actions", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  let completeDeletion;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "delete") {
        completeDeletion = () => client.send(JSON.stringify({ kind: "deletion", thread: command.thread, removed: true }));
      } else server.send(frame);
    });
  });
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), attach = page.locator("#source"), remove = removal(page), undo = undoRemoval(page);
  const select = async () => { await attach.setInputFiles([textFile("a.txt"), textFile("b.txt")]); await remove.waitFor(); };
  const discard = async () => { await select(); await remove.click(); await undo.waitFor(); };
  await prompt.fill("First turn"); await discard(); await prompt.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor(); assert.ok(await undo.isHidden());
  await prompt.fill("Queued turn"); await discard(); await prompt.press("Control+Enter"); assert.ok(await undo.isHidden());
  await page.getByRole("region", { name: "Queued messages" }).getByRole("button", { name: "Pause queue", exact: true }).click();
  await prompt.fill("Unsent draft"); await discard(); await page.locator("#create").click();
  await page.getByRole("button", { name: "First turn", exact: true }).click(); assert.ok(await undo.isHidden());
  fixture.finish(" complete"); await page.locator(".answer-actions").waitFor();
  await select(); await remove.evaluate(node => { window.lockedBulk = node.onclick; });
  const dialog = page.getByRole("dialog", { name: "Delete chat?" });
  await prompt.press("Control+Shift+Delete"); await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await dialog.getByRole("alert").filter({ hasText: /Deletion is unconfirmed/ }).waitFor({ timeout: 10000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.locator("#effort-notice").filter({ hasText: "Deletion is unconfirmed" }).waitFor();
  assert.ok(await remove.isDisabled()); await page.evaluate(() => window.lockedBulk());
  assert.equal(await page.locator("#selected .file").count(), 2);
  completeDeletion(); await remove.waitFor({ state: "hidden" });
  await page.locator("#create").click(); await prompt.fill("Lock after removal"); await discard();
  await undo.evaluate(node => { window.lockedUndo = node.onclick; });
  await prompt.press("Control+Shift+Delete"); await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await dialog.getByRole("alert").filter({ hasText: /Deletion is unconfirmed/ }).waitFor({ timeout: 10000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.locator("#effort-notice").filter({ hasText: "Deletion is unconfirmed" }).waitFor();
  assert.ok(await undo.isDisabled()); await page.evaluate(() => window.lockedUndo());
  assert.ok(await page.locator("#selected").isHidden()); assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
