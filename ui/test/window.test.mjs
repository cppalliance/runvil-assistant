// Drive a fresh, isolated WebView2 profile belonging to this test process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const binary = fileURLToPath(new URL("../../target/debug/runvil-assistant.exe", import.meta.url));

async function attach(profile, app) {
  for (let i = 0; i < 150; i++) {
    if (app.exitCode !== null) throw Error(`Desktop exited with ${app.exitCode}`);
    let active;
    try {
      active = await readFile(join(profile, "EBWebView", "DevToolsActivePort"), "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (active) {
      const [port, path] = active.trim().split(/\r?\n/);
      return chromium.connectOverCDP(`ws://127.0.0.1:${port}${path}`, { timeout: 5000 });
    }
    await delay(100);
  }
  throw Error("WebView2 did not start in the test profile");
}

test("launch the desktop, switch drafts and close the listener", { skip: process.platform !== "win32", timeout: 55000 }, async t => {
  const profile = await mkdtemp(join(tmpdir(), "runvil-assistant-"));
  const app = spawn(binary, [], {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0",
    },
    stdio: "inherit",
  });
  const exited = once(app, "exit");
  t.after(async () => {
    if (app.exitCode === null) app.kill();
    await exited;
    await rm(profile, { force: true, recursive: true, maxRetries: 8, retryDelay: 150 });
  });
  const browser = await attach(profile, app);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent("page");
  page.setDefaultTimeout(8000);
  await page.waitForURL("http://127.0.0.1:*/");
  const origin = page.url();
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent === "");
  const prompt = page.getByRole("textbox", { name: "Message" });
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT });
  await page.waitForFunction(() => document.activeElement?.id === "prompt");
  await prompt.fill("First draft\nline two");
  await page.getByRole("button", { name: "New chat" }).click();
  assert.equal(await prompt.inputValue(), "");
  await prompt.fill("<b>another draft</b>");
  await page.getByRole("button", { name: "First draft" }).click();
  assert.equal(await prompt.inputValue(), "First draft\nline two");
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  assert.equal(await page.getByRole("navigation").count(), 0);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await page.getByRole("button", { name: "<b>another draft</b>" }).click();
  assert.equal(await prompt.inputValue(), "<b>another draft</b>");
  let failNext = true;
  await page.routeWebSocket("**/socket", socket => {
    if (failNext) {
      failNext = false;
      return socket.close();
    }
    socket.connectToServer();
  });
  await page.reload();
  const reconnect = page.getByRole("button", { name: "Reconnect" });
  await reconnect.waitFor();
  await prompt.fill("Written while offline");
  await reconnect.click();
  await page.waitForFunction(() => document.querySelector('[role="status"]')?.textContent === "");
  assert.equal(await prompt.inputValue(), "Written while offline");
  execFileSync("powershell.exe", ["-NoProfile", "-Command",
    `if (-not (Get-Process -Id ${app.pid}).CloseMainWindow()) { exit 1 }`],
    { windowsHide: true });
  const [code] = await Promise.race([exited, delay(4000, ["timeout"], { ref: false })]);
  assert.equal(code, 0);
  await browser.close();
  await assert.rejects(fetch(origin));
});
