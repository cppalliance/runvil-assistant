import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("reviewed draft replacement preserves other composer state and native Undo", { skip: process.platform !== "win32", timeout: 90000 }, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload();
  await page.evaluate(async () => {
    const original = window.fetch; let intercepted = 0;
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      intercepted++; return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), { headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (intercepted !== 1) throw Error("Save interception failed");
  });

  await chooseModel(page);
  const prompt = page.locator("#prompt");
  await prompt.fill("Start work"); await prompt.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await prompt.fill("Keep waiting"); await prompt.press("Control+Enter");
  const waiting = page.locator("#follow-ups").getByText("Keep waiting", { exact: true }); await waiting.waitFor();
  await page.locator("#source").setInputFiles({ name: "retained.txt", mimeType: "text/plain", buffer: Buffer.from("Retain attachment") });
  const attachment = page.locator("#selected").getByText("retained.txt", { exact: true }); await attachment.waitFor();
  await page.getByRole("button", { name: "Open file retained.txt", exact: true }).click();
  const source = page.locator("#file-source"); await source.waitFor();
  await source.click({ position: { x: 8, y: 8 } });
  await source.evaluate(node => window.getSelection().setBaseAndExtent(node.firstChild, 0, node.firstChild, node.textContent.length));
  await page.locator("#add-quote").click();
  await page.locator("#file-viewer").getByRole("textbox", { name: "Note", exact: true }).press("Enter");
  await page.locator("#toggle-panel").click();
  const quote = page.locator("#quotes"); const quoted = await quote.textContent();
  const effects = () => commands.filter(command => ["ask", "askQueued", "steer", "stop", "decide"].includes(command.kind));
  const baseline = effects().length;
  await prompt.fill("staging STAGING staging"); await prompt.press("Control+Shift+e");
  const panel = page.locator("#draft-find"), query = page.locator("#draft-find-query");
  const replacement = page.locator("#draft-replace-text"), apply = page.locator("#draft-replace-apply");
  async function review(find, text, typed = false) {
    await page.locator("#find-draft").click();
    if (typed) { await query.fill(""); await query.pressSequentially(find); } else await query.fill(find);
    await panel.getByRole("button", { name: "Replace text" }).click();
    if (typed) await replacement.pressSequentially(text); else await replacement.fill(text);
  }
  await review("staging", "$& literal", true);
  assert.equal(await apply.textContent(), "Replace all 3 matches");
  await replacement.press("Enter"); assert.ok(await panel.isVisible());
  await replacement.dispatchEvent("compositionstart"); await apply.press("Enter"); assert.ok(await panel.isVisible());
  await replacement.dispatchEvent("compositionend");
  await apply.focus(); await page.keyboard.down("Enter"); await panel.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await prompt.inputValue(), "$& literal $& literal $& literal");
  assert.ok(await attachment.isVisible()); assert.ok(await waiting.isVisible());
  assert.equal(await quote.textContent(), quoted); assert.ok(await quote.isVisible());
  await prompt.press("Control+z"); assert.equal(await prompt.inputValue(), "staging STAGING staging");
  await review("staging", ""); assert.equal(await apply.textContent(), "Delete all 3 matches");
  await apply.click(); assert.equal(await prompt.inputValue(), "  ");
  await prompt.press("Control+z"); assert.equal(await prompt.inputValue(), "staging STAGING staging");
  await prompt.fill("same same"); await review("same", "same"); assert.ok(await apply.isDisabled());
  await page.locator("#draft-find-cancel").click();
  await prompt.fill("x".repeat(1000)); await review("x", "y".repeat(100)); assert.ok(await apply.isDisabled());
  assert.match(await page.locator("#draft-find-count").textContent(), /64 KB/);
  await replacement.fill("ok");
  // Cancellation refuses both native editing and fallback, then allows an explicit retry.
  await prompt.evaluate(node => node.addEventListener("beforeinput", event => {
    event.preventDefault(); event.stopImmediatePropagation();
  }, { once: true }));
  await apply.click(); assert.ok(await panel.isVisible());
  assert.equal(await replacement.inputValue(), "ok"); assert.equal(await prompt.inputValue(), "x".repeat(1000));
  await apply.click();
  assert.equal(await prompt.inputValue(), "ok".repeat(1000));
  await review("ok", "new");
  await prompt.evaluate(node => node.addEventListener("focus", () => {
    node.value = "newer draft"; node.setSelectionRange(3, 3); node.dispatchEvent(new Event("input", { bubbles: true }));
  }, { once: true }));
  await apply.click(); await panel.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "newer draft");
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd]), [3, 3]);
  for (const [width, theme] of [[1121, "light"], [390, "dark"]]) {
    await page.setViewportSize({ width, height: 758 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await prompt.fill("staging common-prefix ".repeat(120)); await review("staging", "reviewed replacement");
    for (const control of [replacement, apply, page.locator("#draft-find-count")]) {
      const box = await control.boundingBox();
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= 758, JSON.stringify(box));
    }
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `replace-${theme}-${width}.png`), scale: "css" });
    await page.locator("#draft-find-cancel").click();
  }
  assert.ok(await attachment.isVisible()); assert.ok(await waiting.isVisible());
  assert.equal(await quote.textContent(), quoted); assert.ok(await quote.isVisible());
  assert.equal(effects().length, baseline); assert.equal(fixture.exchanges.length, 1);
  fixture.finish(" finished"); await desktop.close(true);
});
