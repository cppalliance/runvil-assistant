import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("answer links inspect destinations, preserve drafts, and require a fresh browser activation", {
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
  const prompt = page.locator("#prompt"), dialog = page.getByRole("dialog", { name: "Links in this answer", exact: true });
  const opener = page.getByRole("button", { name: "Links in this answer", exact: true });
  const query = dialog.getByRole("searchbox", { name: "Find links" });
  const headerFits = async () => {
    const bounds = await dialog.evaluate(node => {
      const panel = node.getBoundingClientRect(), header = node.querySelector("header").getBoundingClientRect();
      return { panel: { left: panel.left, right: panel.right, top: panel.top, bottom: panel.bottom },
        header: { left: header.left, right: header.right, top: header.top, bottom: header.bottom },
        position: getComputedStyle(node.querySelector("header")).position };
    });
    assert.equal(bounds.position, "static");
    assert.ok(bounds.header.left >= bounds.panel.left - 1 && bounds.header.right <= bounds.panel.right + 1);
    assert.ok(bounds.header.top >= bounds.panel.top - 1 && bounds.header.bottom <= bounds.panel.bottom + 1);
  };
  await prompt.fill("An answer with links"); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(await opener.count(), 0, "Streaming previews have no chooser");
  fixture.finish("\n\n" + "A long paragraph.\n\n".repeat(35)
    + "[Documentation](https://example.com/manual?q=one#details)\n\n[Documentation](https://example.com/manual?q=one#details)\n\n"
    + "[Alias](https://example.com/manual?q=one#details)\n\n[Other](https://other.example/" + "long-path-".repeat(40)
    + ")\n\n[Unsafe](javascript:alert)\n\n`https://code.example/`\n");
  await opener.waitFor(); await prompt.fill("Keep this unsent draft");
  await page.locator("#source").setInputFiles({ name: "keep.txt", mimeType: "text/plain", buffer: Buffer.from("Keep attachment") });
  await page.locator("#selected").getByRole("button", { name: "Open file keep.txt", exact: true }).waitFor();
  await opener.click(); await query.waitFor(); assert.ok(await query.evaluate(node => node === document.activeElement));
  assert.equal(await dialog.locator("li").count(), 3);
  await query.fill("manual?q=one"); assert.equal(await dialog.locator("li").count(), 2);
  await query.fill("missing"); await dialog.getByText("No links match this search.", { exact: true }).waitFor();
  await query.fill("documentation");
  await query.dispatchEvent("compositionstart"); await page.keyboard.press("Enter"); await page.keyboard.press("Escape");
  assert.ok(await dialog.isVisible()); await query.dispatchEvent("compositionend");
  await page.keyboard.press("Enter"); assert.ok(await dialog.isVisible(), "Query Enter does not navigate");
  await page.evaluate(() => {
    const original = navigator.clipboard.writeText.bind(navigator.clipboard);
    window.restoreLinkClipboard = () => { navigator.clipboard.writeText = original; };
    navigator.clipboard.writeText = async () => { throw Error("Owned clipboard rejection"); };
  });
  await dialog.getByRole("button", { name: "Copy link", exact: true }).click();
  await dialog.getByRole("button", { name: "Copy failed", exact: true }).waitFor();
  assert.ok(await dialog.isVisible());
  await page.evaluate(() => window.restoreLinkClipboard());
  await dialog.getByRole("button", { name: "Copy failed", exact: true }).click();
  await dialog.getByRole("button", { name: "Copied", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.linkOpens.length), 0);
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
  assert.ok(await opener.evaluate(node => node === document.activeElement));
  assert.equal(await prompt.inputValue(), "Keep this unsent draft");
  await opener.click(); assert.equal(await query.inputValue(), ""); await query.fill("documentation");
  await page.keyboard.press("ArrowDown"); await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.url), "https://example.com/manual?q=one#details");
  assert.equal(await page.evaluate(() => window.linkOpens.length), 0);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.linkOpens.length === 1);
  assert.equal(await page.evaluate(() => window.linkOpens[0].url), "https://example.com/manual?q=one#details");
  if (process.env.ASSISTANT_LINK_CAPTURES) {
    const directory = process.env.ASSISTANT_LINK_CAPTURES; await mkdir(directory, { recursive: true });
    for (const theme of ["light", "dark"]) {
      await prompt.focus(); await page.keyboard.press("Control+,");
      await page.getByRole("button", { name: "Appearance", exact: true }).click();
      await page.locator("#settings-theme").selectOption(theme); await page.keyboard.press("Escape");
      await page.locator("#settings").waitFor({ state: "hidden" });
      assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
      for (const width of [1121, 390]) {
        await page.setViewportSize({ width, height: 758 }); await opener.click();
        assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
        await headerFits();
        await page.screenshot({ path: join(directory, `answer-links-${theme}-${width}.png`), scale: "css" });
        await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
      }
    }
  }
  await page.setViewportSize({ width: 780, height: 1000 });
  await prompt.focus();
  const ratio = await page.evaluate(() => devicePixelRatio);
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await page.waitForFunction(({ ratio, percent }) => Math.abs(devicePixelRatio / ratio - percent / 100) < 0.02, { ratio, percent });
  }
  await opener.click();
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
  await dialog.getByRole("button", { name: "Close", exact: true }).focus();
  await headerFits();
  if (process.env.ASSISTANT_LINK_CAPTURES) await page.screenshot({ path: join(process.env.ASSISTANT_LINK_CAPTURES, "answer-links-200.png"), scale: "css" });
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+0");
  await page.waitForFunction(ratio => Math.abs(devicePixelRatio / ratio - 1) < 0.02, ratio);
  await page.setViewportSize({ width: 390, height: 758 }); await page.emulateMedia({ forcedColors: "active" });
  await opener.click(); assert.ok(await query.isVisible());
  await headerFits();
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
  if (process.env.ASSISTANT_LINK_CAPTURES) await page.screenshot({ path: join(process.env.ASSISTANT_LINK_CAPTURES, "answer-links-forced-colors.png"), scale: "css" });
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" }); await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1121, height: 758 });
  assert.equal(await prompt.inputValue(), "Keep this unsent draft");
  assert.ok(await page.locator("#selected").getByText("keep.txt", { exact: true }).isVisible());
  await page.locator("#create").click(); await prompt.fill("Another chat draft");
  await page.locator("nav .chat").filter({ hasText: "An answer with links" }).click();
  await opener.click();
  // Exercise the actual selection owner during a background transition.
  const previousOpener = await opener.elementHandle();
  await page.evaluate(() => [...document.querySelectorAll("nav .chat")].find(node => node.textContent === "Another chat draft").click());
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Another chat draft");
  assert.equal(await previousOpener.evaluate(node => node === document.activeElement), false);
  assert.equal(await page.locator('nav .chat[aria-current="page"]').innerText(), "Another chat draft");
  await page.locator("nav .chat").filter({ hasText: "An answer with links" }).click();
  assert.equal(await prompt.inputValue(), "Keep this unsent draft");
  await page.reload(); await intercept(); await opener.waitFor();
  // File attachments deliberately do not persist across reload. Establish a
  // fresh draft before checking the restored answer's chooser lifetime.
  await prompt.fill("Keep this unsent draft");
  await page.locator("#source").setInputFiles({ name: "keep.txt", mimeType: "text/plain", buffer: Buffer.from("Keep attachment") });
  await page.locator("#selected").getByRole("button", { name: "Open file keep.txt", exact: true }).waitFor();
  await opener.click();
  assert.equal(await dialog.locator("li").count(), 3, "Cold history restores the same answer links");
  await page.evaluate(() => document.querySelector(".answer").replaceChildren(document.createTextNode("Replaced answer")));
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.linkOpens.length), 0);
  assert.equal(await prompt.inputValue(), "Keep this unsent draft");
  assert.ok(await page.locator("#selected").getByText("keep.txt", { exact: true }).isVisible());
  assert.equal(commands.filter(command => command.kind === "ask").length, 1);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
