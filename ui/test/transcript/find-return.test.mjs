import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 80000 };
const offset = pane => pane.evaluate(node => [node.scrollLeft, node.scrollTop]);
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function scroll(pane, left, top) {
  await pane.evaluate((node, point) => node.scrollTo(...point), [left, top]);
  return offset(pane);
}

test("held Enter dismisses Find once without editing the returned draft in Ctrl+Enter mode", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.evaluate(async () => {
    const original = window.fetch;
    window.findSaveCalls = [];
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.findSaveCalls.push(JSON.parse(request.body));
      return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), {
        headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
      }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null });
    if (window.findSaveCalls.length !== 1 || window.findSaveCalls[0].text !== null) throw Error("Save interception failed");
    window.findSaveCalls = [];
  });
  await chooseModel(page);
  const prompt = page.locator("#prompt"), bar = page.locator("#find"), input = bar.locator("input");
  await prompt.fill("Find an answer"); await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done\n\n" + "Public paragraph.\n\n".repeat(45));
  await page.locator(".answer-actions").waitFor();
  await prompt.press("Control+Comma");
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "General", exact: true }).click();
  await page.locator("#send-key").selectOption("ctrlEnter");
  await page.getByRole("button", { name: "Close settings", exact: true }).click();
  const draft = "Keep my unfinished draft", outcomes = [];
  for (const name of ["Return to reading position", "Close find"]) {
    await prompt.fill(draft); await prompt.evaluate(node => node.setSelectionRange(5, 13, "backward"));
    await prompt.press("Control+f"); await input.fill("Public paragraph.");
    await bar.getByRole("button", { name, exact: true }).focus();
    await page.keyboard.down("Enter"); await bar.waitFor({ state: "hidden" });
    await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
    outcomes.push({ name, state: await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd,
      node.selectionDirection, document.activeElement === node]) });
  }
  assert.deepEqual(outcomes, ["Return to reading position", "Close find"].map(name => ({ name, state: [draft, 5, 13, "backward", true] })));
  await prompt.press("End"); await prompt.press("Enter");
  assert.equal(await prompt.inputValue(), draft + "\n", "A fresh Enter remains native editing after dismissal keyup");
  await prompt.press("Control+z"); assert.equal(await prompt.inputValue(), draft);
  await prompt.press("Control+f"); await input.fill("Public paragraph.");
  await bar.getByRole("button", { name: "Close find", exact: true }).focus();
  await page.keyboard.down("Enter"); await bar.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+f"); await input.waitFor();
  const count = bar.locator("output"), initial = await count.textContent();
  await page.keyboard.down("Enter");
  assert.equal(await count.textContent(), initial, "Reopening Find does not transfer the held dismissal key to result navigation");
  await page.keyboard.up("Enter"); await input.press("Enter");
  assert.equal(await count.textContent(), "2 / 45 results", "Fresh Enter still navigates results");
  await input.press("Escape"); assert.equal(await prompt.inputValue(), draft);
  assert.equal(fixture.exchanges.length, 1);
  assert.deepEqual(await page.evaluate(() => window.findSaveCalls), []);
  await desktop.close(true);
});

test("Find Return restores chat and code positions, retains manual disclosures and leaves the draft untouched", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 }); await chooseModel(page);
  const prompt = page.locator("#prompt"), log = page.locator("#transcript"), bar = page.locator("#find");
  const input = bar.locator("input"), back = bar.getByRole("button", { name: "Return to reading position", exact: true });
  await page.locator("#source").setInputFiles({ name: "report.txt", mimeType: "text/plain",
    buffer: Buffer.from("Earlier report\n".repeat(80) + "HIDDEN_NEEDLE\n" + "Later report\n".repeat(80)) });
  fixture.requestCommands({ path: "/report.txt", offset: 1, limit: 200 });
  await prompt.fill("Inspect the report"); await page.locator("#send").click();
  await page.locator(".approval").getByRole("button", { name: "Allow once", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done\n\n" + "Long public paragraph.\n\n".repeat(55) + "```text\n" + "wide ".repeat(400) + "CODE_NEEDLE\n```\n");
  await page.locator(".answer-actions").waitFor();
  const code = page.locator(".answer pre"); await code.waitFor();
  await prompt.fill("Keep my unfinished draft"); await prompt.evaluate(node => node.setSelectionRange(5, 13, "backward"));
  const nested = await scroll(code, 70, 0), original = await scroll(log, 0, 140);
  const requests = fixture.exchanges.length;
  await prompt.press("Control+f"); await input.fill("CODE_NEEDLE");
  assert.ok((await offset(code))[0] > nested[0]); assert.ok((await offset(log))[1] > original[1]);
  await input.fill("Long public paragraph.");
  const count = bar.locator("output");
  assert.equal(await count.textContent(), "1 / 55 results");
  await input.press("Control+g"); assert.equal(await count.textContent(), "2 / 55 results");
  await input.press("Control+Shift+g"); assert.equal(await count.textContent(), "1 / 55 results");
  await input.press("Shift+F3"); assert.equal(await count.textContent(), "55 / 55 results");
  await input.press("F3"); assert.equal(await count.textContent(), "1 / 55 results");
  assert.equal(await input.evaluate(node => document.activeElement === node), true);
  await input.press("Control+f"); await input.fill("No matching phrase");
  await back.focus(); await back.press("Enter"); await bar.waitFor({ state: "hidden" }); await settle(page);
  assert.deepEqual(await offset(log), original); assert.deepEqual(await offset(code), nested);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection,
    document.activeElement === node]), ["Keep my unfinished draft", 5, 13, "backward", true]);
  await prompt.press("Control+f"); await input.fill("CODE_NEEDLE");
  const found = await offset(log); await input.press("Escape"); await bar.waitFor({ state: "hidden" });
  assert.deepEqual(await offset(log), found, "Escape retains the result position");
  await prompt.press("Control+f"); await input.fill("HIDDEN_NEEDLE");
  const details = log.locator(".tool-group > details").first();
  assert.equal(await details.evaluate(node => node.open), true);
  await back.click(); await settle(page); assert.equal(await details.evaluate(node => node.open), false);
  assert.deepEqual(await offset(log), found, "A new Find captures the current position");
  await prompt.press("Control+f"); await input.fill("HIDDEN_NEEDLE");
  const summary = details.locator(":scope > summary");
  await summary.press("Enter"); await summary.press("Enter");
  await back.click(); assert.equal(await details.evaluate(node => node.open), true, "Manual disclosure ownership survives Return");
  await prompt.press("Control+f"); await input.fill("CODE_NEEDLE");
  await page.locator("#create").click(); assert.equal(await bar.isVisible(), false);
  await page.locator("nav .chat").filter({ hasText: "Inspect the report" }).click();
  const fresh = await scroll(log, 0, 220);
  await prompt.press("Control+f"); await input.fill("CODE_NEEDLE"); await back.click();
  assert.deepEqual(await offset(log), fresh, "A chat switch discards the previous Find origin");
  assert.equal(await prompt.inputValue(), "Keep my unfinished draft"); assert.equal(fixture.exchanges.length, requests);
  await desktop.close(true);
});

test("Find Return restores Files offsets and starts fresh after tab and preview changes at narrow width", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer"), source = page.locator("#file-source");
  const preview = page.locator("#file-preview"), bar = page.locator("#find"), input = bar.locator("input");
  const back = bar.getByRole("button", { name: "Return to reading position", exact: true });
  const lines = prefix => Array.from({ length: 300 }, (_, i) => prefix + " line " + (i + 1) + " " + "wide ".repeat(40)).join("\n");
  await prompt.fill("Keep my file draft");
  await page.locator("#source").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from(lines("A")) },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from(lines("B")) },
    { name: "guide.md", mimeType: "text/plain", buffer: Buffer.from(Array.from({ length: 100 }, (_, i) => "## Section " + i + "\n\nParagraph " + i).join("\n\n")) },
  ]);
  const first = page.getByRole("button", { name: "Open file a.txt", exact: true }); await first.waitFor();
  await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(5, 10)); await first.click();
  const original = await scroll(source, 70, 900);
  await source.press("Control+f"); await input.fill("A line 240");
  assert.ok((await offset(source))[1] > original[1]);
  await input.fill("A line ");
  const count = bar.locator("output");
  assert.equal(await count.textContent(), "1 / 300 results");
  await input.press("Control+g"); assert.equal(await count.textContent(), "2 / 300 results");
  await input.press("Shift+F3"); assert.equal(await count.textContent(), "1 / 300 results");
  await input.press("Meta+Shift+g"); assert.equal(await count.textContent(), "300 / 300 results");
  assert.equal(await input.inputValue(), "A line ");

  await back.focus(); await back.press("Space"); await bar.waitFor({ state: "hidden" }); await settle(page);
  assert.deepEqual(await offset(source), original); assert.equal(await source.evaluate(node => document.activeElement === node), true);
  await source.press("Control+f"); await input.fill("A line 270");
  await page.getByRole("button", { name: "Open file b.txt", exact: true }).click(); assert.equal(await bar.isVisible(), false);
  const second = await scroll(source, 35, 450);
  await source.press("Control+f"); await input.fill("B line 240"); await back.click(); await settle(page);
  assert.deepEqual(await offset(source), second);
  await page.getByRole("button", { name: "Open file guide.md", exact: true }).click(); await preview.waitFor();
  await scroll(preview, 0, 700); await preview.press("Control+f"); await input.fill("Paragraph 90");
  await panel.locator("#file-options").click(); await panel.locator("#rich-preview").click(); assert.equal(await bar.isVisible(), false);
  await source.waitFor(); await page.setViewportSize({ width: 390, height: 758 }); await settle(page);
  const plain = await scroll(source, 0, 1100);
  await source.press("Control+f"); await input.fill("Paragraph 95");
  assert.equal(await bar.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await mkdir(process.env.ASSISTANT_SCREENSHOT, { recursive: true });
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "find-return-narrow.png"), scale: "css" });
  }
  // A resize can change visible text; Return still restores the saved offsets.
  await page.setViewportSize({ width: 430, height: 720 });
  await back.focus(); await back.press("Enter"); await bar.waitFor({ state: "hidden" }); await settle(page);
  assert.deepEqual(await offset(source), plain);
  await source.press("Control+f"); await input.fill("Paragraph 80");
  await panel.getByRole("button", { name: "Close tab", exact: true }).click(); assert.equal(await bar.isVisible(), false);
  await page.keyboard.press("Control+Alt+b");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep my file draft", 5, 10]);
  assert.equal(fixture.exchanges.length, 0); await desktop.close(true);
});
