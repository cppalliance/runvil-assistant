// Exercise the actual native Tauri/WebKit app. Only inference is a local fixture.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { provider } from "../desktop.mjs";

const suite = process.argv[2] ?? "smoke";
assert.ok(["smoke", "save-copy"].includes(suite));
const output = "/outputs", cleanup = [];
await mkdir(output, { recursive: true });
const profile = await mkdtemp("/work/profile-");
const fixture = await provider({ after: action => cleanup.push(action) });
const driverLog = createWriteStream(join(output, "driver.log"));
const driver = spawn("tauri-driver", ["--port", "4444", "--native-port", "4445"], {
  env: { ...process.env, RUNVIL_ASSISTANT_DATA_DIR: join(profile, "state"),
    RUNVIL_CREDENTIALS_DIR: join(profile, "credentials"), XDG_CONFIG_HOME: join(profile, "config"),
    XDG_DATA_HOME: join(profile, "data"), RUNVIL_GATEWAY_URL: fixture.url,
    RUNVIL_GATEWAY_TOKEN: fixture.token, NO_PROXY: "127.0.0.1,localhost" },
  stdio: ["ignore", "pipe", "pipe"],
});
driver.stdout.pipe(driverLog); driver.stderr.pipe(driverLog);
let driverFailure;
driver.on("error", error => { driverFailure = error; });
const driverClosed = new Promise(resolve => driver.once("close", resolve));
let session;
const elementKey = "element-6066-11e4-a52e-4f735466cecf";
async function log(event, data = {}) {
  const line = JSON.stringify({ event, ...data }); console.log(line);
  await appendFile(join(output, "events.jsonl"), line + "\n");
}
async function request(method, path, body) {
  const response = await fetch("http://127.0.0.1:4444" + path, {
    method, headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20000),
  });
  const result = await response.json();
  if (!response.ok || result.value?.error) throw Error(JSON.stringify(result));
  return result.value;
}
const command = (method, path, body) => request(method, "/session/" + session + path, body);
const script = (source, ...args) => command("POST", "/execute/sync", { script: source, args });
async function until(label, check, timeout = 15000) {
  const end = Date.now() + timeout; let cause;
  do {
    try { const value = await check(); if (value) return value; } catch (error) { cause = error; }
    await delay(100);
  } while (Date.now() < end);
  throw Error("Timed out waiting for " + label, { cause });
}
async function element(selector) {
  return (await command("POST", "/element", { using: "css selector", value: selector }))[elementKey];
}
async function click(selector) { await command("POST", "/element/" + await element(selector) + "/click", {}); }
async function textButton(label, selector = "button") {
  const item = await script("return Array.from(document.querySelectorAll(arguments[1])).find(e => e.textContent.trim() === arguments[0] && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')", label, selector);
  assert.ok(item?.[elementKey], "Visible button: " + label);
  await command("POST", "/element/" + item[elementKey] + "/click", {});
}
async function type(selector, text) {
  const id = await element(selector);
  await command("POST", "/element/" + id + "/clear", {});
  await command("POST", "/element/" + id + "/value", { text, value: [...text] });
}
const text = selector => script("return document.querySelector(arguments[0])?.textContent", selector);
async function screenshot(name) {
  execFileSync("import", ["-window", "root", join(output, name + ".png")], { timeout: 10000 });
}
async function webviewScreenshot(name, bestEffort = false) {
  const readiness = `({ ready: document.readyState, visibility: document.visibilityState,
    connected: document.querySelector('#connection')?.textContent === '',
    startupHidden: document.querySelector('#startup')?.hidden ?? null,
    saveComplete: document.querySelector('.toast p')?.textContent === 'Copy saved.' })`;
  let state, failure;
  try {
    state = await script(`const opportunity = { ready: false };
      window.__testRenderOpportunity = opportunity;
      requestAnimationFrame(() => requestAnimationFrame(() => opportunity.ready = true));
      return ${readiness}`);
    state = await until("rendering opportunity before " + name,
      () => script(`return window.__testRenderOpportunity?.ready ? ${readiness} : null`), 3000);
  } catch (error) {
    failure = error;
  }
  // Frame callbacks offer rendering time; they do not acknowledge OS presentation.
  // Keep the raw display capture even when a failed webview cannot prepare it.
  try {
    await log("capture-preparation", { name, renderingOpportunity: !failure, state: state ?? null });
  } finally {
    await screenshot(name);
  }
  if (failure && !bestEffort) throw failure;
}
function xdo(...args) { return execFileSync("xdotool", args, { encoding: "utf8", timeout: 10000 }).trim(); }
async function dialog() {
  return until("native Save dialog", () => xdo("search", "--onlyvisible", "--name", "^Save a text copy$").split("\n")[0]);
}
async function saveMenu() {
  await click("#current");
  await textButton("Save loaded chat as Markdown…", ".chat-menu:popover-open button");
}
function nativeSave(mode, destination) {
  try {
    return execFileSync("python3", ["ui/test/container/native-save.py", mode, destination],
      { encoding: "utf8", timeout: 5000 });
  } catch (error) { if (error.status === 3) return; throw error; }
}
async function saveSuite() {
  const destination = join(profile, "saved-copy.md");
  const expected = "# Container native test\n\nContainer native test\n\nHello\n\nNative exact 雪 text.\n";
  await writeFile(destination, "existing disposable content");
  await saveMenu();
  let window = await dialog();
  await screenshot("save-cancel-dialog");
  await log("native-dialog-cancel", { window, destination });
  xdo("windowactivate", "--sync", window); xdo("key", "--clearmodifiers", "Escape");
  await until("cancel result", async () => (await text(".toast p"))?.includes("No file was selected"));
  assert.equal(await readFile(destination, "utf8"), "existing disposable content");
  await textButton("Save again…", ".toast button");
  window = await dialog();
  xdo("windowactivate", "--sync", window);
  xdo("key", "--clearmodifiers", "ctrl+l");
  xdo("key", "--clearmodifiers", "ctrl+a");
  xdo("type", "--clearmodifiers", "--delay", "1", destination);
  const selected = await until("exact native Save destination", () => nativeSave("inspect-save", destination));
  await screenshot("save-selected-destination");
  assert.ok(nativeSave("accept-save", destination));
  await log("native-save-selected", JSON.parse(selected));
  // Observe the real GTK confirmation and the disposable filename before
  // activating Replace. No keyboard guess or webview dialog substitutes it.
  const confirmation = await until("native replacement confirmation", () => nativeSave("inspect-replace", destination));
  await screenshot("save-replace-confirmation");
  assert.ok(nativeSave("accept-replace", destination));
  await log("native-replace-confirmed", JSON.parse(confirmation));
  await until("native file replacement", async () => await readFile(destination, "utf8") === expected);
  await until("saved result", async () => await text(".toast p") === "Copy saved.");
  assert.equal(await script("return document.querySelector('#prompt').value"), "Keep container draft");
  assert.equal(fixture.exchanges.length, 1);
  await webviewScreenshot("save-complete");
  await writeFile(join(output, "saved-copy.md"), await readFile(destination));
  await log("save-copy-passed", { bytes: Buffer.byteLength(expected), destination });
}

try {
  await until("tauri-driver", () => {
    if (driverFailure) throw driverFailure;
    return request("GET", "/status");
  });
  const started = await request("POST", "/session", {
    capabilities: { alwaysMatch: { "tauri:options": { application: "/work/target/debug/rv-assistant" } } },
  });
  session = started.sessionId;
  assert.ok(session, "Real native WebDriver session");
  await command("POST", "/timeouts", { implicit: 0, script: 15000, pageLoad: 20000 });
  await until("connected native app", async () => await text("#connection") === "");
  assert.equal(await script("return typeof window.__TAURI_INTERNALS__?.invoke"), "function");
  await click('[title="Select model"]');
  await type("#model", "openrouter/vendor/fixture");
  await textButton("Use model");
  await type("#prompt", "Container native test");
  await click("#send");
  await until("real fixture model request", () => fixture.exchanges.length === 1);
  await until("streamed native answer", async () => (await text(".answer"))?.includes("Hello"));
  fixture.finish("\n\nNative exact 雪 text.");
  await until("terminal answer actions", () => script("return !!document.querySelector('.answer-actions')"));
  await type("#prompt", "Keep container draft");
  await log("native-window", {
    handles: await command("GET", "/window/handles"), url: await command("GET", "/url"),
    windows: xdo("search", "--onlyvisible", "--name", "Runvil Assistant"),
    state: await script("return { visible: document.visibilityState, answer: document.querySelector('.answer')?.textContent, draft: document.querySelector('#prompt').value }"),
  });
  await webviewScreenshot("native-smoke");
  await log("smoke-passed", { engine: "native Tauri + WebKit2GTK", requests: fixture.exchanges.length });
  if (suite === "save-copy") await saveSuite();
  await writeFile(join(output, "result.json"), JSON.stringify({ passed: true, suite, native: true }, null, 2));
} catch (error) {
  await webviewScreenshot("failure", true).catch(() => {});
  await log("failed", { message: error.stack });
  await writeFile(join(output, "result.json"), JSON.stringify({ passed: false, suite, message: error.message }, null, 2));
  process.exitCode = 1;
} finally {
  if (session) await command("DELETE", "").catch(() => {});
  driver.kill("SIGTERM");
  await Promise.race([driverClosed, delay(5000, undefined, { ref: false })]);
  for (const stop of cleanup.reverse()) await stop();
  driverLog.end();
  if (process.exitCode) {
    await readFile(join(profile, "saved-copy.md"))
      .then(bytes => writeFile(join(output, "failed-copy.md"), bytes)).catch(() => {});
  }
  await rm(profile, { recursive: true, force: true });
}
