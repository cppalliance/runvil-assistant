import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("answer sections preserve exact heading identity, drafts, and keyboard reading", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  async function intercept() {
    await page.evaluate(async () => {
      const original = window.fetch;
      window.linkOpens = []; window.saveCalls = [];
      window.fetch = (resource, request) => {
        const url = new URL(String(resource)), command = decodeURIComponent(url.pathname);
        if (url.hostname === "ipc.localhost" && ["/save_text_copy", "/plugin:opener|open_url"].includes(command)) {
          (command === "/save_text_copy" ? window.saveCalls : window.linkOpens).push(JSON.parse(request.body));
          return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), {
            headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
          }));
        }
        return original(resource, request);
      };
      await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null });
      await window.__TAURI_INTERNALS__.invoke("plugin:opener|open_url", { url: null });
      if (window.saveCalls.length !== 1 || window.linkOpens.length !== 1) throw Error("IPC interception failed");
      window.saveCalls = []; window.linkOpens = [];
    });
  }
  await page.reload(); await intercept(); await chooseModel(page);

  const prompt = page.locator("#prompt"), opener = page.getByRole("button", { name: "Sections in this answer", exact: true });
  const dialog = page.getByRole("dialog", { name: "Sections in this answer", exact: true });
  const query = dialog.getByRole("searchbox", { name: "Find sections" });
  await prompt.fill("A structured answer"); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor(); assert.equal(await opener.count(), 0);
  fixture.finish("\n\n# Overview\n\n" + "A paragraph to read.\n\n".repeat(30)
    + "## Recovery\n\nFirst recovery.\n\n# Details\n\n" + "More detail.\n\n".repeat(30) + "## Recovery\n\nSecond recovery.\n\n");
  await opener.waitFor();
  await prompt.fill("Keep draft"); await prompt.press("End"); await page.keyboard.type("!");
  await page.locator("#source").setInputFiles({ name: "keep.txt", mimeType: "text/plain", buffer: Buffer.from("Keep attachment") });
  await opener.click(); await query.waitFor(); assert.ok(await query.evaluate(node => node === document.activeElement));
  assert.equal(await dialog.locator("li").count(), 4);
  await page.keyboard.type("recovery"); assert.equal(await dialog.locator("li").count(), 2);
  assert.deepEqual(await dialog.locator("li").evaluateAll(rows => rows.map(row => row.value)), [2, 4]);
  await query.dispatchEvent("compositionstart"); await page.keyboard.press("Enter"); await page.keyboard.press("Escape");
  assert.ok(await dialog.isVisible()); await query.dispatchEvent("compositionend");
  await page.keyboard.down("Escape"); await dialog.waitFor({ state: "hidden" });
  await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.ok(await opener.evaluate(node => node === document.activeElement));
  await prompt.focus(); await prompt.press("Control+z"); assert.equal(await prompt.inputValue(), "Keep draft");
  await opener.click(); await query.fill("recovery");
  const target = page.locator(".answer h3").nth(1);
  await dialog.locator("li button").nth(1).focus();
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await dialog.waitFor({ state: "hidden" }); assert.ok(await target.evaluate(node => node === document.activeElement));
  assert.equal(await target.getAttribute("tabindex"), "-1"); assert.equal(await prompt.inputValue(), "Keep draft");
  await opener.click();
  assert.equal(await target.getAttribute("tabindex"), null);
  await target.evaluate(node => { node.textContent = "Changed recovery"; });
  await dialog.waitFor({ state: "hidden" }); assert.ok(await opener.evaluate(node => node === document.activeElement));
  await opener.click(); await dialog.getByRole("button", { name: "Changed recovery", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  for (const theme of ["light", "dark"]) for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await opener.click(); await query.waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
    const geometry = await dialog.evaluate(node => {
      const a = node.getBoundingClientRect(), b = node.querySelector("header").getBoundingClientRect();
      return { fits: b.left >= a.left - 1 && b.right <= a.right + 1 && b.top >= a.top - 1 && b.bottom <= a.bottom + 1,
        overflow: node.scrollWidth > node.clientWidth + 1 };
    });
    assert.ok(geometry.fits); assert.equal(geometry.overflow, false);
    if (process.env.ASSISTANT_SECTION_CAPTURES) {
      await mkdir(process.env.ASSISTANT_SECTION_CAPTURES, { recursive: true });
      await page.screenshot({ path: join(process.env.ASSISTANT_SECTION_CAPTURES, `sections-${theme}-${width}.png`), scale: "css" });
    }
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 780, height: 1000 }); await prompt.focus();
  const ratio = await page.evaluate(() => devicePixelRatio);
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await page.waitForFunction(({ ratio, percent }) => Math.abs(devicePixelRatio / ratio - percent / 100) < 0.02, { ratio, percent });
  }
  await opener.click(); assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
  if (process.env.ASSISTANT_SECTION_CAPTURES) await page.screenshot({ path: join(process.env.ASSISTANT_SECTION_CAPTURES, "sections-200.png"), scale: "css" });
  await page.keyboard.press("Escape"); await page.keyboard.press("Control+0");
  await page.waitForFunction(ratio => Math.abs(devicePixelRatio / ratio - 1) < 0.02, ratio);
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.emulateMedia({ forcedColors: "active" }); await opener.click();
  if (process.env.ASSISTANT_SECTION_CAPTURES) await page.screenshot({ path: join(process.env.ASSISTANT_SECTION_CAPTURES, "sections-forced-colors.png"), scale: "css" });
  await page.keyboard.press("Escape"); await page.emulateMedia({ forcedColors: "none" });
  assert.ok(await page.locator("#selected").getByText("keep.txt", { exact: true }).isVisible());
  await page.locator("#create").click(); await prompt.fill("Another draft");
  await page.locator("nav .chat").filter({ hasText: "A structured answer" }).click(); await opener.click();
  const previous = await opener.elementHandle();
  await page.evaluate(() => [...document.querySelectorAll("nav .chat")].find(node => node.textContent === "Another draft").click());
  await dialog.waitFor({ state: "hidden" }); assert.equal(await prompt.inputValue(), "Another draft");
  assert.equal(await previous.evaluate(node => node === document.activeElement), false);
  await page.locator("nav .chat").filter({ hasText: "A structured answer" }).click();
  await page.reload(); await intercept(); await opener.waitFor(); await prompt.fill("Fresh draft");
  await opener.click(); await query.fill("recovery"); assert.equal(await dialog.locator("li").count(), 2);
  await page.keyboard.press("Escape"); assert.equal(await prompt.inputValue(), "Fresh draft");
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(commands.filter(command => ["ask", "askQueued", "steer"].includes(command.kind)).length, 1);
  await desktop.close(true);
});
