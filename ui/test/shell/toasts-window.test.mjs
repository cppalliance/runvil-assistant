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
    await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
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


test("modal notices keep viewport placement through glass, motion and close without stealing input or blocking commands", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.noticeZoomCalls = 0;
    window.fetch = (resource, options) => {
      const url = new URL(String(resource));
      if (url.hostname === "ipc.localhost" && decodeURIComponent(url.pathname).slice(1) === "plugin:webview|set_webview_zoom") {
        window.noticeZoomCalls++;
        return Promise.resolve(new Response("Fixture native failure", {
          headers: { "Content-Type": "text/plain", "Tauri-Response": "error" },
        }));
      }
      return fetch(resource, options);
    };
  });
  const prompt = page.locator("#prompt");
  await prompt.fill("Preserve original draft"); await prompt.evaluate(node => node.setSelectionRange(2, 9, "backward"));
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Zoom in/ }).click();
  const stack = page.locator(".toast-stack"); await stack.waitFor();
  assert.equal(await stack.getAttribute("popover"), null);
  assert.equal(await page.locator(":popover-open").count(), 0);
  const before = await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  await page.evaluate(() => {
    const dialog = document.createElement("dialog"); dialog.id = "notice-glass-dialog";
    dialog.style.backdropFilter = "blur(20px)"; dialog.style.transform = "translateY(4px)";
    const input = document.createElement("input"); input.setAttribute("aria-label", "Notice dialog draft");
    input.value = "Preserve modal draft"; dialog.append(input);
    dialog.addEventListener("close", () => {
      window.noticeCloseHadPopover = !!document.querySelector(":popover-open");
      const origin = document.querySelector("#prompt"); origin.focus(); origin.setSelectionRange(2, 9, "backward");
    });
    document.body.append(dialog); dialog.showModal(); input.focus(); input.setSelectionRange(3, 8, "backward");
  });
  const dialog = page.locator("#notice-glass-dialog"), input = dialog.getByRole("textbox", { name: "Notice dialog draft" });
  await dialog.locator(".toast-stack:popover-open").waitFor();
  assert.equal(await stack.getAttribute("popover"), "manual");
  assert.deepEqual(await input.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    [true, 3, 8, "backward"]);
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 760 });
    const geometry = await stack.evaluate(node => {
      const rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      return { rect: rect.toJSON(), viewport: [innerWidth, innerHeight],
        visual: [visualViewport.width, visualViewport.height, visualViewport.offsetLeft, visualViewport.offsetTop],
        position: style.position, inset: style.inset, margin: style.margin, transform: style.transform,
        zoom: getComputedStyle(document.documentElement).zoom };
    });
    if (process.env.ASSISTANT_SCREENSHOT) {
      await page.screenshot({
        path: join(process.env.ASSISTANT_SCREENSHOT, `toasts-modal-motion-${width}.png`), scale: "css",
      });
    }
    assert.equal(Math.abs(geometry.rect.right - (geometry.viewport[0] - 16)) < 2
      && Math.abs(geometry.rect.bottom - (geometry.viewport[1] - 16)) < 2, true,
    "modal glass and transforms cannot establish the notice containing block: " + JSON.stringify(geometry));
    assert.equal(await stack.evaluate(node => getComputedStyle(node).animationName), "none");
    assert.equal(await input.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node;
    }), true, "the notice no longer sits against the dialog controls");
  }
  await page.mouse.click(2, 2);
  assert.equal(await stack.isVisible(), true); assert.equal(await dialog.isVisible(), true);
  await input.click(); await input.evaluate(node => node.setSelectionRange(3, 8, "backward"));
  const beforeUpdate = await page.evaluate(() => window.noticeZoomCalls);
  await input.press("Control+=");
  await page.waitForFunction(count => window.noticeZoomCalls === count + 1, beforeUpdate);
  assert.deepEqual(await input.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    [true, 3, 8, "backward"], "a late notice update does not claim the active input");
  await page.evaluate(() => {
    const second = document.createElement("dialog"); second.id = "notice-newer-dialog";
    second.style.backdropFilter = "blur(20px)";
    const input = document.createElement("input"); input.setAttribute("aria-label", "Newer modal draft");
    input.value = "Newer draft"; second.append(input);
    second.addEventListener("close", () => {
      const prior = document.querySelector('#notice-glass-dialog input'); prior.focus(); prior.setSelectionRange(3, 8, "backward");
    });
    document.body.prepend(second); second.showModal(); input.focus(); input.setSelectionRange(1, 4, "backward");
  });
  const newer = page.locator("#notice-newer-dialog"); await newer.locator(".toast-stack:popover-open").waitFor();
  assert.deepEqual(await newer.getByRole("textbox").evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, 1, 4]);
  await stack.getByRole("button", { name: "Retry zoom", exact: true }).focus();
  await page.keyboard.press("Escape"); await newer.waitFor({ state: "hidden" });
  await dialog.locator(".toast-stack:popover-open").waitFor();
  assert.deepEqual(await input.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, 3, 8]);
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => window.noticeCloseHadPopover === false);
  await page.locator("body > .toast-stack").waitFor();
  assert.equal(await stack.getAttribute("popover"), null); assert.equal(await page.locator(":popover-open").count(), 0);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), before);
  await prompt.press("Control+Shift+e");
  assert.equal(await page.locator("#view").evaluate(node => node.classList.contains("expanded")), true,
    "a persistent body notice is not a blocking picker");
  await page.keyboard.press("Escape");
  const retry = stack.getByRole("button", { name: "Retry zoom", exact: true });
  await retry.focus(); const count = await page.evaluate(() => window.noticeZoomCalls);
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await page.waitForFunction(count => window.noticeZoomCalls === count + 1, count);
  assert.equal(await page.evaluate(() => window.noticeZoomCalls), count + 1);
  assert.equal(await prompt.inputValue(), before[0]);
  await desktop.close(true);
});
