import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("table Markdown copy keeps exact snapshots, draft editing and bounded reader geometry", {
  skip: process.platform !== "win32", timeout: 120000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await page.reload();
  await page.evaluate(async () => {
    const original = window.fetch; window.tableSaveCalls = 0;
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.tableSaveCalls++; return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), {
        headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
      }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null });
    if (window.tableSaveCalls !== 1) throw Error("Save interception failed");
    const actualWrite = navigator.clipboard.writeText.bind(navigator.clipboard);
    window.tableAttempts = []; window.tableCopyMode = "real";
    navigator.clipboard.writeText = text => {
      window.tableAttempts.push(text);
      if (window.tableCopyMode === "real") return actualWrite(text);
      if (window.tableCopyMode === "denied") return Promise.reject(Error("Owned clipboard denial"));
      if (window.tableCopyMode === "pending") return new Promise(resolve => { window.finishTableCopy = resolve; });
      return Promise.resolve();
    };
  });
  await chooseModel(page);
  const prompt = page.locator("#prompt");
  await prompt.fill("Compare these table rows"); await page.locator("#send").click();
  const article = page.locator("article").last(), answer = article.locator(".answer");
  await answer.getByText("Hello", { exact: true }).waitFor();
  fixture.preview("\n\n| Preview |\n| --- |\n| unfinished |");
  await answer.getByRole("region", { name: "Scrollable table" }).waitFor();
  assert.equal(await answer.getByRole("button", { name: "Copy table as Markdown", exact: true }).count(), 0);
  const rows = Array.from({ length: 40 }, (_, index) => `| Item ${index} | **Value ${index}** |`);
  const table = '| Name | Result |\n| :--- | ---: |\n| [Docs][ref] | `a\\|b` |\n' + rows.join("\n");
  fixture.finish("\n\nBefore this table.\n\n" + table.split("\n").map(line => "> " + line).join("\n")
    + '\n\n[ref]: <https://example.com/a?x=1&amp;y=2> "Documentation"\n\n'
    + '| Other |\n| --- |\n| separate |\n\n'
    + '| Limited |\n| --- |\n| [large][large] |\n\n[large]: /large "' + "&".repeat(220_000) + '"\n\nAfter this table.');
  await article.locator(".answer-actions").waitFor();
  const box = answer.locator(".markdown-table").filter({ hasText: "Item 39" });
  const copy = box.locator(".copy"), reader = box.getByRole("region", { name: "Scrollable table" });
  await copy.waitFor();
  const expected = table + '\n\n[ref]: <https://example.com/a?x=1&#38;y=2> "Documentation"';
  await prompt.fill("Keep draft"); await prompt.press("x");
  await prompt.evaluate(node => node.setSelectionRange(2, 7, "backward"));
  const caret = await prompt.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]);
  await copy.click(); await page.waitForFunction(() => window.tableAttempts.length === 1);
  assert.equal(await page.evaluate(() => window.tableAttempts[0]), expected);
  await box.getByRole("button", { name: "Copied", exact: true }).waitFor();
  // Read back the real write without prompting for browser clipboard-read permission.
  const actualClipboard = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "[Console]::OutputEncoding = [Text.UTF8Encoding]::new(); [Console]::Write((Get-Clipboard -Raw))"],
  { encoding: "utf8", windowsHide: true, timeout: 10000 });
  assert.ok(actualClipboard === expected.replaceAll("\n", "\r\n"), "OS clipboard must contain the exact table with Windows line endings");
  assert.equal(await copy.getAttribute("aria-label"), "Copied");
  assert.equal(await copy.locator(".table-copy-label").isVisible(), false);
  assert.equal(await prompt.inputValue(), "Keep draftx");
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]), caret);
  await copy.locator(".table-copy-label").waitFor({ state: "visible" });
  assert.equal(await copy.getAttribute("aria-label"), "Copy table as Markdown");
  await prompt.press("Control+z"); assert.equal(await prompt.inputValue(), "Keep draft");
  await page.locator("#source").setInputFiles({ name: "kept.txt", mimeType: "text/plain", buffer: Buffer.from("Keep attachment") });
  await page.locator("#selected").getByText("kept.txt", { exact: true }).waitFor();
  await page.evaluate(() => { window.tableCopyMode = "denied"; });
  await copy.click(); await box.getByRole("button", { name: "Copy failed", exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Keep draft");
  await page.evaluate(() => { window.tableCopyMode = "success"; });
  await copy.click(); await box.getByRole("button", { name: "Copied", exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.tableAttempts), [expected, expected, expected]);
  const limited = answer.locator(".markdown-table").filter({ hasText: "Limited" });
  await limited.locator(".copy").click();
  await limited.getByRole("button", { name: "Table not copied: exceeds 1 MiB of Markdown.", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.tableAttempts.length), 3);
  const directory = process.env.ASSISTANT_TABLE_CAPTURES;
  if (directory) await mkdir(directory, { recursive: true });
  for (const theme of ["light", "dark"]) {
    await prompt.focus(); await page.keyboard.press("Control+,");
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await page.locator("#settings-theme").selectOption(theme); await page.keyboard.press("Escape");
    await page.locator("#settings").waitFor({ state: "hidden" });
    assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 758 });
      await copy.scrollIntoViewIfNeeded(); await reader.evaluate(node => { node.scrollTop = 180; });
      const bounds = await box.evaluate(node => {
        const box = node.getBoundingClientRect(), button = node.querySelector("button").getBoundingClientRect();
        const reader = node.querySelector(".table-scroll"), header = reader.querySelector("thead").getBoundingClientRect();
        return { left: box.left, right: box.right, buttonLeft: button.left, buttonRight: button.right,
          top: reader.scrollTop, header: header.top, reader: reader.getBoundingClientRect().top };
      });
      assert.ok(bounds.buttonLeft >= bounds.left - 1 && bounds.buttonRight <= bounds.right + 1);
      assert.equal(bounds.top, 180); assert.ok(Math.abs(bounds.header - bounds.reader) <= 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (directory) await page.screenshot({ path: join(directory, `table-copy-${theme}-${width}.png`), scale: "css" });
      await limited.scrollIntoViewIfNeeded();
      assert.ok(await limited.evaluate(node => node.scrollWidth <= node.clientWidth));
      if (directory) await page.screenshot({ path: join(directory, `table-refusal-${theme}-${width}.png`), scale: "css" });
    }
  }
  await page.setViewportSize({ width: 780, height: 1000 }); await prompt.focus();
  const ratio = await page.evaluate(() => devicePixelRatio);
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await page.waitForFunction(({ ratio, percent }) => Math.abs(devicePixelRatio / ratio - percent / 100) < 0.02, { ratio, percent });
  }
  await limited.scrollIntoViewIfNeeded();
  assert.ok(await limited.evaluate(node => node.scrollWidth <= node.clientWidth));
  if (directory) await page.screenshot({ path: join(directory, "table-refusal-200.png"), scale: "css" });
  await page.keyboard.press("Control+0"); await page.waitForFunction(ratio => Math.abs(devicePixelRatio - ratio) < 0.02, ratio);
  await page.setViewportSize({ width: 390, height: 758 }); await page.emulateMedia({ forcedColors: "active" });
  await copy.scrollIntoViewIfNeeded(); assert.ok(await copy.isVisible());
  if (directory) await page.screenshot({ path: join(directory, "table-copy-forced-colors.png"), scale: "css" });
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1121, height: 758 });
  const old = await copy.elementHandle();
  await page.evaluate(() => { window.tableCopyMode = "pending"; });
  await copy.click(); await copy.click();
  assert.equal(await page.evaluate(() => window.tableAttempts.length), 4, "Pending copy suppresses repeat writes");
  await page.locator("#create").click(); await prompt.fill("Another draft");
  await old.evaluate(node => node.click());
  assert.equal(await page.evaluate(() => window.tableAttempts.length), 4, "Retired control cannot start another write");
  await page.evaluate(() => window.finishTableCopy());
  await old.evaluate(node => node.click());
  assert.equal(await page.evaluate(() => window.tableAttempts.length), 4, "Resolved old control stays retired");
  assert.equal(await prompt.inputValue(), "Another draft");
  assert.equal(await page.getByRole("button", { name: "Copied", exact: true }).count(), 0);
  await page.locator("nav .chat").filter({ hasText: "Compare these table rows" }).click();
  assert.equal(await prompt.inputValue(), "Keep draft");
  assert.ok(await page.locator("#selected").getByText("kept.txt", { exact: true }).isVisible());
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(await page.evaluate(() => window.tableSaveCalls), 1, "No Save gesture escaped the proven preflight");
  await desktop.close(true);
});
