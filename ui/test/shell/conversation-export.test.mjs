import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 60000 };
const label = "Save loaded chat as Markdown…";

async function interceptSave(page) {
  // Invalid arguments exercise the actual allowed command without a chooser.
  const invalid = await page.evaluate(async () => {
    try { await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }); }
    catch (error) { return String(error); }
  });
  assert.match(invalid, /invalid args.*text/i);
  await page.evaluate(async () => {
    const fetch = window.fetch;
    window.savedCopies = [];
    window.saveResult = { kind: "noSelection" };
    window.fetch = (resource, options) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return fetch(resource, options);
      window.savedCopies.push(JSON.parse(options.body));
      const response = () => new Response(JSON.stringify(window.saveResult), {
        headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
      });
      if (window.delaySave) return new Promise(resolve => { window.finishSave = () => resolve(response()); });
      return Promise.resolve(response());
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null });
    if (window.savedCopies.length !== 1 || window.savedCopies[0].text !== null) throw Error("Save interception failed; chooser interactions are unsafe");
    window.savedCopies = [];
  });
}

async function finish(page, fixture, prompt, answer) {
  await page.locator("#prompt").fill(prompt);
  await page.locator("#prompt").press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(answer);
  await page.locator(".answer-actions").last().waitFor();
}

async function saveCurrent(page) {
  await page.locator("#current").click();
  await page.getByRole("menu", { name: "Chat options" }).getByRole("menuitem", { name: label, exact: true }).click();
}

test("save loaded Markdown handles no selection, write failure and explicit retry without changing draft or dispatching", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await interceptSave(page);
  await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("PRIVATE_BODY") });
  await page.locator("#selected").getByText("note.txt", { exact: true }).waitFor();
  await finish(page, fixture, "First **question**", "\n\n```txt\n雪  \n\tcode\n```");
  await finish(page, fixture, "Second question", " second answer");
  const prompt = page.locator("#prompt");
  await prompt.fill("UNSENT_DRAFT");
  await prompt.evaluate(node => node.setSelectionRange(2, 7));
  await saveCurrent(page);
  const notice = page.locator(".toast").filter({ hasText: /save|saved|Saving/ });
  await notice.getByText("No file was selected; nothing was saved.", { exact: true }).waitFor();
  const first = await page.evaluate(() => window.savedCopies[0]);
  assert.equal(first.suggestedName, "conversation.md");
  assert.match(first.text, /First \*\*question\*\*/);
  assert.match(first.text, /Second question/);
  assert.match(first.text, /`note.txt`/);
  assert.match(first.text, /```txt\n雪  \n\tcode\n```/);
  assert.doesNotMatch(first.text, /PRIVATE_BODY|UNSENT_DRAFT/);
  assert.deepEqual(Object.keys(first).sort(), ["suggestedName", "text"]);
  await page.evaluate(() => { window.saveResult = { kind: "writeFailed" }; });
  await notice.getByRole("button", { name: "Save again…" }).click();
  await notice.getByText(/Could not save the copy/).waitFor();
  await prompt.fill("NEWER_DRAFT");
  await prompt.evaluate(node => node.setSelectionRange(1, 4));
  await page.evaluate(() => { window.saveResult = { kind: "saved" }; });
  await notice.getByRole("button", { name: "Save again…" }).focus();
  await page.keyboard.down("Enter");
  await notice.getByText("Copy saved.", { exact: true }).waitFor();
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.deepEqual(await page.evaluate(() => window.savedCopies), [first, first, first]);
  assert.equal(await notice.getByRole("button", { name: "Save again…" }).isVisible(), false);
  assert.equal(await prompt.inputValue(), "NEWER_DRAFT");
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd]), [1, 4]);
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});

test("saving another loaded chat never selects it and late or unconfirmed results cannot target a new draft", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await interceptSave(page);
  await chooseModel(page);
  await finish(page, fixture, "Saved chat", " saved answer");
  await page.locator("#create").click();
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep current draft");
  await prompt.evaluate(node => node.setSelectionRange(5, 12));
  await page.evaluate(() => { window.delaySave = true; });
  await page.locator("nav .chat").filter({ hasText: "Saved chat" }).click({ button: "right" });
  await page.getByRole("menu", { name: "Chat options" }).getByRole("menuitem", { name: label }).click();
  await page.waitForFunction(() => window.savedCopies.length === 1);
  assert.equal(await prompt.inputValue(), "Keep current draft");
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd]), [5, 12]);
  await page.locator("#create").click();
  await prompt.fill("New selected draft");
  await prompt.focus();
  await page.evaluate(() => { window.saveResult = { kind: "saved" }; window.finishSave(); window.delaySave = false; });
  await page.locator(".toast").filter({ hasText: /save|saved|Saving/ }).waitFor({ state: "hidden" });
  assert.equal(await prompt.evaluate(node => document.activeElement === node), true);
  assert.equal(await prompt.inputValue(), "New selected draft");
  await page.evaluate(() => { window.saveResult = { unexpected: "lost reply" }; });
  await page.locator("nav .chat").filter({ hasText: "Saved chat" }).click({ button: "right" });
  await page.getByRole("menu", { name: "Chat options" }).getByRole("menuitem", { name: label }).click();
  const notice = page.locator(".toast").filter({ hasText: /save|saved|Saving/ });
  await notice.getByText(/Saving could not be confirmed/).waitFor();
  await page.setViewportSize({ width: 390, height: 760 });
  assert.ok(await notice.evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight; }));
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "save-copy-narrow.png"), scale: "css" });
  await page.setViewportSize({ width: 1121, height: 758 });
  const row = page.locator("nav .chat").filter({ hasText: "Saved chat" });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await row.waitFor({ state: "detached" });
  await notice.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "New selected draft");
  await page.getByRole("button", { name: "Archived chats", exact: true }).click();
  await page.getByRole("button", { name: "Saved chat Restore and open", exact: true }).click();
  assert.equal(await notice.isVisible(), false, "Restoring the target cannot revive a stale save retry");
  await page.locator("#create").click(); await prompt.fill("Keep draft through deletion");
  await page.evaluate(() => { window.saveResult = { kind: "writeFailed" }; });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: label }).click();
  await notice.getByText(/Could not save the copy/).waitFor();
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete chat?" }).getByRole("button", { name: "Delete", exact: true }).click();
  await row.waitFor({ state: "detached" });
  await notice.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Keep draft through deletion");
  assert.equal(await page.evaluate(() => window.savedCopies.length), 3);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});

// Explicit coordinator-only acceptance. No ordinary run may open a native dialog.
test("real native Save dialog cancels then confirms replacing only an isolated disposable file", {
  skip: process.platform !== "win32" || process.env.ASSISTANT_SAVE_REAL !== "1", timeout: 300000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  await finish(page, fixture, "Native export", "\n\n雪 exact text.");
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep this native test draft");
  const destination = join(profile, "saved-copy 雪.md");
  const expected = "# Native export\n\nNative export\n\nHello\n\n雪 exact text.\n";
  await writeFile(destination, "disposable previous contents");
  const notice = page.locator(".toast").filter({ hasText: /save|saved|Saving/ });
  await saveCurrent(page);
  console.log(JSON.stringify({ nativeSaveAcceptance: "cancel", dialog: "Save a text copy", profile, destination, expected }));
  await notice.getByText("No file was selected; nothing was saved.", { exact: true }).waitFor({ timeout: 140000 });
  assert.equal(await readFile(destination, "utf8"), "disposable previous contents");
  await notice.getByRole("button", { name: "Save again…" }).click();
  console.log(JSON.stringify({ nativeSaveAcceptance: "overwrite", dialog: "Save a text copy", profile, destination, expected }));
  await notice.getByText("Copy saved.", { exact: true }).waitFor({ timeout: 140000 });
  assert.equal(await readFile(destination, "utf8"), expected);
  assert.equal(await prompt.inputValue(), "Keep this native test draft");
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
