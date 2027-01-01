import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { session } from "../desktop.mjs";

test("independent recovery notices share one responsive stack above the active modal without taking focus", {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.emulateMedia({ reducedMotion: "reduce" });
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep this draft");
  await page.evaluate(async () => {
    const fetch = window.fetch;
    window.noticeNativeCalls = [];
    window.fetch = (resource, options) => {
      const url = new URL(String(resource));
      const command = decodeURIComponent(url.pathname).slice(1);
      if (url.hostname === "ipc.localhost" && ["plugin:webview|set_webview_zoom", "plugin:window|is_fullscreen"].includes(command)) {
        window.noticeNativeCalls.push(command);
        return Promise.resolve(new Response("Fixture native failure", {
          headers: { "Content-Type": "text/plain", "Tauri-Response": "error" },
        }));
      }
      return fetch(resource, options);
    };
    await window.__TAURI_INTERNALS__.invoke("plugin:webview|set_webview_zoom", { label: "main", value: null }).catch(() => {});
    if (window.noticeNativeCalls.join() !== "plugin:webview|set_webview_zoom") throw Error("Native interception did not observe its harmless probe");
    window.noticeNativeCalls = [];
  });
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Zoom in/ }).click();
  const zoom = page.locator(".toast").filter({ hasText: "Couldn’t change zoom" });
  await zoom.waitFor();
  await page.keyboard.press("F11");
  const fullscreen = page.locator(".toast").filter({ hasText: "Couldn’t update full screen" });
  await fullscreen.waitFor();
  assert.equal(await page.locator(".toast-stack").count(), 1);
  assert.equal(await page.locator(".toast").count(), 2);
  assert.equal(await prompt.evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Control+Comma");
  const settings = page.locator("#settings");
  await settings.waitFor();
  await settings.locator(".toast-stack").waitFor();
  await zoom.getByRole("button", { name: "Retry zoom", exact: true }).focus();
  assert.equal(await zoom.getByRole("button", { name: "Retry zoom", exact: true }).evaluate(node => document.activeElement === node), true);
  assert.equal(await zoom.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)?.closest(".toast") === node;
  }), true, "the stack is interactive above the modal");
  await page.evaluate(() => {
    const second = document.createElement("dialog"); second.id = "toast-test-dialog";
    const close = document.createElement("button"); close.textContent = "Close test dialog";
    close.onclick = () => second.close(); second.append(close);
    document.body.prepend(second); second.showModal();
  });
  await page.locator("#toast-test-dialog .toast-stack").waitFor();
  await page.getByRole("button", { name: "Close test dialog", exact: true }).click();
  await settings.locator(".toast-stack").waitFor();
  await settings.getByRole("button", { name: "Close settings", exact: true }).click();
  await page.locator("body > .toast-stack").waitFor();
  await page.setViewportSize({ width: 390, height: 760 });
  const bounds = await page.locator(".toast-stack").boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  for (const theme of ["light", "dark"]) {
    await prompt.click(); await page.keyboard.press("Control+Comma");
    await page.locator("#settings-theme").selectOption(theme);
    await settings.getByRole("button", { name: "Close settings", exact: true }).click();
    for (const [size, width] of [["normal", 1100], ["narrow", 390]]) {
      await page.setViewportSize({ width, height: 760 });
      if (process.env.ASSISTANT_SCREENSHOT) {
        const protocol = await page.context().newCDPSession(page);
        const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        await writeFile(join(process.env.ASSISTANT_SCREENSHOT, `toasts-${theme}-${size}.png`), Buffer.from(data, "base64"));
        await protocol.detach();
      }
    }
  }
  await prompt.click();
  await page.evaluate(() => { navigator.clipboard.readText = () => Promise.reject(Error("Fixture clipboard denial")); });
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: "Paste", exact: true }).click();
  const guidance = page.locator(".toast").filter({ hasText: "Use Ctrl+V to paste into the message." });
  await guidance.hover();
  await page.waitForTimeout(5100);
  assert.equal(await guidance.isVisible(), true, "hover pauses a transient notice");
  await guidance.getByRole("button", { name: "Dismiss notification", exact: true }).focus();
  await page.mouse.move(1, 1);
  await page.waitForTimeout(5100);
  assert.equal(await guidance.isVisible(), true, "keyboard focus continues to pause the notice after pointer exit");
  await prompt.focus();
  await guidance.waitFor({ state: "hidden", timeout: 6000 });
  await zoom.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  assert.equal(await page.locator(".toast").count(), 1);
  assert.equal(await fullscreen.isVisible(), true);
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.equal((await page.evaluate(() => window.noticeNativeCalls)).filter(command => command === "plugin:webview|set_webview_zoom").length, 1,
    "notices never replay zoom changes; passive fullscreen reads can follow viewport changes");
  await desktop.close(true);
});
