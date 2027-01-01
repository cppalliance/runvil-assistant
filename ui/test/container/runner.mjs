// Exercise the actual native Tauri/WebKit app. Only inference is a local fixture.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { provider, savedState } from "../desktop.mjs";

const suite = process.argv[2] ?? "smoke";
assert.ok(["smoke", "save-copy", "project-selection", "answer-sections"].includes(suite));
const output = "/outputs", cleanup = [];
await mkdir(output, { recursive: true });
const profile = await mkdtemp("/work/profile-");
if (suite === "project-selection") {
  const project = join(profile, "Selection");
  await mkdir(join(project, "docs"), { recursive: true });
  await Promise.all(Array.from({ length: 100 }, (_, index) => writeFile(join(project, `file-${String(index).padStart(3, "0")}.txt`), `Fixture ${index}`)));
  await writeFile(join(project, "docs", "note.txt"), "Nested fixture");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ selected: 0,
    items: [{ text: "Container draft", project: "selection", model: "" }],
    projects: [{ id: "selection", name: "Selection", path: project }],
  })));
}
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

async function projectSelectionSuite() {
  // Only this suite bypasses Save. The actual save-copy suite stays native.
  await script(`const native = window.__TAURI_INTERNALS__, original = window.fetch;
    const destination = native.convertFileSrc('save_text_copy', 'ipc');
    window.selectionSaves = []; window.selectionCommands = []; window.selectionSaveProbe = false;
    const guarded = (resource, request) => {
      if (String(resource) !== destination) return original(resource, request);
      window.selectionSaves.push(JSON.parse(request.body));
      return Promise.resolve(new Response(JSON.stringify({ kind: 'noSelection' }), {
        headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' }
      }));
    };
    window.fetch = guarded;
    if (window.fetch !== guarded) throw Error('Save interception unavailable');
    native.invoke('save_text_copy', { text: null, suggestedName: null }).then(result => {
      window.selectionSaveProbe = result.kind === 'noSelection' && window.selectionSaves.length === 1
        && window.selectionSaves[0].text === null;
      window.selectionSaves = [];
    });
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function(frame) {
      const value = JSON.parse(frame);
      window.selectionCommands.push({ kind: value.kind, path: value.path });
      return send.call(this, frame);
    };`);
  await until("proven Save interception", () => script("return window.selectionSaveProbe"));
  const draft = "Review this please";
  await type("#prompt", draft);
  await script("document.querySelector('#prompt').setSelectionRange(7, 11, 'backward')");
  const snapshot = () => script("const p = document.querySelector('#prompt'); return [p.value, p.selectionStart, p.selectionEnd, p.selectionDirection]");
  const initial = await snapshot();
  await click("#toggle-panel");
  const row = path => `.project-tree [data-path="${path}"]`;
  await until("real project tree", () => script("return !!document.querySelector(arguments[0])", row("/project/file-000.txt")));
  const bar = ".tree-selection";
  const summary = () => text(bar + ' [role="status"]');
  async function key(value, modifier) {
    const actions = [...(modifier ? [{ type: "keyDown", value: modifier }] : []),
      { type: "keyDown", value }, { type: "keyUp", value },
      ...(modifier ? [{ type: "keyUp", value: modifier }] : [])];
    try { await command("POST", "/actions", { actions: [{ type: "key", id: "selection-keys", actions }] }); }
    finally { await command("DELETE", "/actions"); }
  }
  await textButton("Select files", bar + " button");
  await click(row("/project/file-000.txt"));
  await key("a", "\uE009");
  assert.equal(await summary(), "100 files selected");
  assert.ok(await script("return document.querySelectorAll('.project-tree [role=treeitem]').length < 100"));
  await key("\uE00C");
  assert.deepEqual(await snapshot(), initial);
  await textButton("Select files", bar + " button");
  await click(row("/project/file-001.txt"));
  await click(row("/project/file-000.txt"));
  await click(row("/project/docs"));
  await until("nested project file", () => script("return !!document.querySelector(arguments[0])", row("/project/docs/note.txt")));
  await click(row("/project/docs/note.txt"));
  await click(row("/project/docs"));
  assert.equal(await summary(), "3 files selected · 1 outside this view");
  // Large input is fixture setup; all selection and Add actions use real controls.
  await script(`const p = document.querySelector('#prompt'); p.value = 'é'.repeat(32760);
    p.dispatchEvent(new Event('input', { bubbles: true })); p.setSelectionRange(p.value.length - 1, p.value.length, 'backward');`);
  const large = await snapshot();
  await textButton("Add 3 references to chat", bar + " button");
  await until("atomic size refusal", async () => (await text(bar + ' [role="alert"]'))?.includes("64 KB"));
  assert.deepEqual(await snapshot(), large);
  assert.equal(await summary(), "3 files selected · 1 outside this view");
  await webviewScreenshot("project-selection-refused");
  await type("#prompt", draft);
  await script("document.querySelector('#prompt').setSelectionRange(7, 11, 'backward')");
  await textButton("Add 3 references to chat", bar + " button");
  const paths = ["/project/file-001.txt", "/project/file-000.txt", "/project/docs/note.txt"];
  const expected = "Review " + paths.map(path => `[${path.split('/').at(-1)}](${path})`).join(" ") + " please";
  assert.equal((await snapshot())[0], expected);
  assert.ok(await script("return document.activeElement === document.querySelector('#prompt')"));
  assert.ok(await script("return Array.from(document.querySelectorAll('.tree-selection button')).some(b => b.textContent === 'Select files' && !b.hidden)"));
  assert.deepEqual(await script("return window.selectionSaves"), []);
  const commands = await script("return window.selectionCommands");
  assert.deepEqual(commands.filter(item => ["ask", "askQueued", "decide", "stop", "steer", "previewFile"].includes(item.kind)), []);
  assert.deepEqual(commands.filter(item => item.kind === "listFolder").map(item => item.path), ["/project", "/project/docs"]);
  assert.equal(fixture.exchanges.length, 1);
  for (let index = 0; index < 100; index++) {
    assert.equal(await readFile(join(profile, "Selection", `file-${String(index).padStart(3, "0")}.txt`), "utf8"), `Fixture ${index}`);
  }
  assert.equal(await readFile(join(profile, "Selection", "docs", "note.txt"), "utf8"), "Nested fixture");
  await webviewScreenshot("project-selection-added");
  await log("project-selection-passed", { logicalSelection: 100, added: paths.length, extraModelRequests: 0, previews: 0 });
}

async function answerSectionsSuite() {
  // This suite alone intercepts Save; save-copy continues using real GTK dialogs.
  await script(`const native = window.__TAURI_INTERNALS__, original = window.fetch;
    const destination = native.convertFileSrc('save_text_copy', 'ipc');
    window.sectionSaves = []; window.sectionCommands = []; window.sectionSaveProbe = false;
    window.fetch = (resource, request) => {
      if (String(resource) !== destination) return original(resource, request);
      window.sectionSaves.push(JSON.parse(request.body));
      return Promise.resolve(new Response(JSON.stringify({ kind: 'noSelection' }), {
        headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' }
      }));
    };
    native.invoke('save_text_copy', { text: null, suggestedName: null }).then(result => {
      window.sectionSaveProbe = result.kind === 'noSelection' && window.sectionSaves.length === 1
        && window.sectionSaves[0].text === null;
      window.sectionSaves = [];
    });
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function(frame) {
      window.sectionCommands.push(JSON.parse(frame).kind); return send.call(this, frame);
    };`);
  await until("Sections Save interception", () => script("return window.sectionSaveProbe"));
  const draft = "Keep selected Linux draft";
  await type("#prompt", draft);
  await script("document.querySelector('#prompt').setSelectionRange(5, 13, 'backward')");
  const snapshot = () => script("const p = document.querySelector('#prompt'); return [p.value, p.selectionStart, p.selectionEnd, p.selectionDirection]");
  const initial = await snapshot();
  const panel = ".answer-sections[open]";
  const open = async () => {
    await textButton("Sections in this answer", ".answer-actions button");
    await until("Sections modal", () => script("return !!document.querySelector(arguments[0])", panel));
  };
  const closed = () => until("Sections dismissed", () => script("return !document.querySelector('.answer-sections[open]')"));
  const escape = async () => {
    try { await command("POST", "/actions", { actions: [{ type: "key", id: "sections-keys", actions: [
      { type: "keyDown", value: "\uE00C" }, { type: "keyUp", value: "\uE00C" },
    ] }] }); } finally { await command("DELETE", "/actions"); }
  };
  await open();
  assert.equal(await script("return document.activeElement === document.querySelector('.answer-sections input')"), true);
  assert.deepEqual(await script("return [...document.querySelectorAll('.answer-sections li button')].map(b => b.textContent)"), ["Overview", "Recovery", "Details", "Recovery"]);
  await type(panel + " input", "recovery");
  assert.deepEqual(await script("return [...document.querySelectorAll('.answer-sections li')].map(row => row.value)"), [2, 4]);
  await webviewScreenshot("answer-sections-open");
  await escape(); await closed(); assert.deepEqual(await snapshot(), initial);
  assert.equal(await script("return document.activeElement?.textContent === 'Sections in this answer'"), true);
  await open(); await type(panel + " input", "missing");
  assert.equal(await text(panel + ' [role="status"]'), "No sections match this search.");
  await type(panel + " input", "recovery"); await click(panel + " li:last-child button"); await closed();
  assert.equal(await script("return document.activeElement === document.querySelectorAll('.answer h3')[1]"), true);
  assert.equal(await script("return document.querySelectorAll('.answer h3')[1].getAttribute('tabindex')"), "-1");
  assert.deepEqual(await snapshot(), initial);
  await webviewScreenshot("answer-sections-target");
  await open(); assert.equal(await script("return document.querySelectorAll('.answer h3')[1].getAttribute('tabindex')"), null);
  await textButton("Close", panel + " button"); await closed(); assert.deepEqual(await snapshot(), initial);
  await click("#create"); await type("#prompt", "Another Linux draft");
  await textButton("Container native test", "nav .chat"); await open();
  // Exercise the application's real selection owner while the modal is open.
  await script("[...document.querySelectorAll('nav .chat')].find(n => n.textContent === 'Another Linux draft').click()");
  await closed(); assert.equal((await snapshot())[0], "Another Linux draft");
  assert.equal(await script("return document.activeElement?.textContent === 'Sections in this answer'"), false);
  await textButton("Container native test", "nav .chat"); assert.equal((await snapshot())[0], draft);
  await open();
  // Exact-render invalidation: never retarget a chooser to replacement headings.
  await script("document.querySelector('.answer').replaceChildren(document.createTextNode('Replacement answer'))");
  await closed(); assert.equal((await snapshot())[0], draft);
  await textButton("Sections in this answer", ".answer-actions button");
  assert.equal(await script("return !!document.querySelector('.answer-sections[open]')"), false);
  assert.deepEqual(await script("return window.sectionSaves"), []);
  assert.deepEqual((await script("return window.sectionCommands")).filter(kind => ["ask", "askQueued", "steer", "stop", "decide"].includes(kind)), []);
  assert.equal(fixture.exchanges.length, 1);
  await log("answer-sections-passed", { headings: 4, duplicateTarget: 4, extraModelRequests: 0, saves: 0, draftSelectionPreserved: true });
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
  fixture.finish(suite === "answer-sections"
    ? "\n\n# Overview\n\n" + "Public paragraph.\n\n".repeat(25) + "## Recovery\n\nFirst recovery.\n\n# Details\n\n"
      + "More details.\n\n".repeat(25) + "## Recovery\n\nSecond recovery."
    : "\n\nNative exact 雪 text.");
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
  if (suite === "project-selection") await projectSelectionSuite();
  if (suite === "answer-sections") await answerSectionsSuite();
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
