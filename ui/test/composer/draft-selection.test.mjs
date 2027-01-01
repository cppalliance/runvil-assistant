import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "../desktop.mjs";

test("ordinary chat visits and Search Return hand off the latest native draft range without sending", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.evaluate(async () => {
    const original = window.fetch;
    window.draftSaves = [];
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.draftSaves.push(JSON.parse(request.body));
      return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), { headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (window.draftSaves.length !== 1 || window.draftSaves[0].text !== null) throw Error("Save interception failed; chooser gestures are unsafe");
    window.draftSaves = [];
  });
  await page.setViewportSize({ width: 1121, height: 800 });
  const prompt = page.locator("#prompt");
  const range = node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection];
  await prompt.fill("First unsent draft");
  await prompt.evaluate(node => node.setSelectionRange(2, 7, "backward"));
  await prompt.press("Control+Alt+Shift+a");
  assert.deepEqual(await prompt.evaluate(range), ["First unsent draft", 2, 7, "backward"]);
  await prompt.press("Control+n");
  await prompt.fill("Second unsent draft");
  await prompt.evaluate(node => node.setSelectionRange(3, 9, "forward"));
  await page.getByRole("button", { name: "First unsent draft", exact: true }).click();
  assert.deepEqual(await prompt.evaluate(range), ["First unsent draft", 2, 7, "backward"]);
  await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(8, 12, "forward"));
  await prompt.press("Control+Shift+e");
  await prompt.press("Control+k");
  const query = page.locator("#query");
  await query.fill("Second unsent draft"); await query.press("Enter");
  await page.waitForFunction(() => document.querySelector("#prompt").value === "Second unsent draft");
  assert.deepEqual(await prompt.evaluate(range), ["Second unsent draft", 3, 9, "forward"]);
  await page.keyboard.press("Control+Shift+p");
  const commands = page.locator("#command-query");
  await commands.fill("Return to search origin"); await commands.press("Enter");
  await page.waitForFunction(() => document.querySelector("#prompt").value === "First unsent draft");
  assert.deepEqual(await prompt.evaluate(range), ["First unsent draft", 8, 12, "forward"]);
  await prompt.fill("Replaced first draft");
  await prompt.evaluate(node => node.setSelectionRange(1, 4, "backward"));
  await page.getByRole("button", { name: "Second unsent draft", exact: true }).click();
  await page.getByRole("button", { name: "Replaced first draft", exact: true }).click();
  assert.deepEqual(await prompt.evaluate(range), ["Replaced first draft", 1, 4, "backward"]);
  assert.equal(fixture.exchanges.length, 0);
  assert.deepEqual(await page.evaluate(() => window.draftSaves), []);
  await desktop.close(true);
});
