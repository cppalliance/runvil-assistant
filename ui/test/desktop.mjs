// Drive a fresh, isolated WebView2 profile belonging to this test process.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

async function executable(profile) {
  if (process.env.ASSISTANT_TEST_PORTABLE !== "1") {
    return fileURLToPath(new URL("../../target/debug/runvil-assistant.exe", import.meta.url));
  }
  const archive = fileURLToPath(new URL("../../target/runvil-assistant-windows.zip", import.meta.url));
  const folder = join(profile, "Runvil Assistant");
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
    "[System.IO.Compression.ZipFile]::ExtractToDirectory($env:TEST_PACKAGE, $env:TEST_FOLDER)"],
  { windowsHide: true, env: { ...process.env, TEST_PACKAGE: archive, TEST_FOLDER: folder } });
  assert.deepEqual(await readdir(folder), ["runvil-assistant.exe"]);
  const binary = join(folder, "runvil-assistant.exe");
  const image = await readFile(binary);
  const header = image.readUInt32LE(0x3c);
  assert.equal(image.readUInt32LE(header), 0x4550, "Expected a Windows executable");
  // The subsystem field has the same offset in PE32 and PE32+.
  assert.equal(image.readUInt16LE(header + 24 + 68), 2, "Expected a GUI app without a console");
  return binary;
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function attach(profile, app, port) {
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 250; i++) {
    if (app.exitCode !== null) throw Error(`Desktop exited with ${app.exitCode}`);
    const version = await fetch(origin + "/json/version", {
      signal: AbortSignal.timeout(500),
    }).catch(() => undefined);
    if (version?.ok) {
      const { webSocketDebuggerUrl } = await version.json();
      assert.ok(webSocketDebuggerUrl.startsWith("ws://127.0.0.1:" + port + "/"));
      return chromium.connectOverCDP(webSocketDebuggerUrl, { timeout: 5000 });
    }
    await delay(100);
  }
  const children = execFileSync("powershell.exe", ["-NoProfile", "-Command",
    `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${app.pid}' | Select-Object Name,SessionId`],
    { windowsHide: true, encoding: "utf8" });
  throw Error(`WebView2 debugger did not open. Profile entries: ${await readdir(profile)}. Children: ${children}`);
}

// Keep each response open until the test observes the partial answer or cancels.
export async function provider(t) {
  const exchanges = [];
  const listings = [];
  let commands = [];
  let progress;
  let pauseNext = false;
  let failNext;
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      listings.push(res);
      if (listings.length === 1) {
        res.writeHead(400).end("private catalog error");
      } else if (listings.length === 2) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.flushHeaders();
      } else {
        const reasoning = listings.length === 3 ? { supported_efforts: ["none", "low", "high"] } : undefined;
        const data = [
          { id: "vendor/swift" },
          { id: "vendor/fixture", context_length: 128000, top_provider: { context_length: 32000 }, reasoning },
          { id: "other/model" },
        ];
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data }));
      }
      return;
    }
    const body = [];
    for await (const chunk of req) body.push(chunk);
    exchanges.push({ path: req.url, ...JSON.parse(Buffer.concat(body)), res });
    if (failNext) {
      const { status, detail } = failNext;
      failNext = undefined;
      res.writeHead(status).end("sensitive test error: should never appear " + detail);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    if (commands.length) {
      const tool_calls = commands.map((command, index) => ({
        index, id: "call" + index, type: "function",
        function: command.name
          ? { name: command.name, arguments: JSON.stringify(command.args) }
          : command.mcpTool
          ? { name: "CallDynamicTool", arguments: JSON.stringify({ toolName: command.mcpTool, arguments: command.args }) }
          : { name: "pattern" in command ? "Grep" : "glob_pattern" in command ? "Glob" : "target_directory" in command ? "ListDir" : "Read",
              arguments: JSON.stringify(command) },
      }));
      commands = [];
      if (progress) {
        const update = { choices: [{ index: 0, delta: { content: progress }, finish_reason: null }] };
        res.write("data: " + JSON.stringify(update) + "\n\n");
        progress = undefined;
      }
      const end = { choices: [{ index: 0, delta: { tool_calls }, finish_reason: "tool_calls" }] };
      end.usage = { prompt_tokens: 9950, completion_tokens: 50, total_tokens: 10000 };
      res.end("data: " + JSON.stringify(end) + "\n\ndata: [DONE]\n\n");
      return;
    }
    if (pauseNext) {
      pauseNext = false;
      res.flushHeaders();
    } else res.write('data: {"choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}\n\n');
  });
  const port = await listen(server);
  t.after(() => { server.close(); server.closeAllConnections(); });
  return {
    url: "http://127.0.0.1:" + port + "/v1",
    exchanges,
    listings,
    requestTools(...tools) { commands = tools; },
    requestCommands(...scripts) { commands = scripts; },
    announce(message, ...scripts) { progress = message; commands = scripts; },
    pause() { pauseNext = true; },
    fail(status = 400, detail = "") { failNext = { status, detail }; },
    preview(content, exchange = exchanges.at(-1)) {
      const chunk = { choices: [{ index: 0, delta: { content }, finish_reason: null }] };
      exchange.res.write("data: " + JSON.stringify(chunk) + "\n\n");
    },
    finish(content = " <world>", tokens, reason = "stop", exchange = exchanges.at(-1)) {
      const end = { choices: [{ index: 0, delta: { content }, finish_reason: reason }] };
      if (tokens) end.usage = { prompt_tokens: tokens - 50, completion_tokens: 50, total_tokens: tokens };
      exchange.res.end("data: " + JSON.stringify(end) + "\n\ndata: [DONE]\n\n");
    },
  };
}

async function start(cleanup, profile, environment, binary, { relativeState = false, expectFailure = false } = {}) {
  const webview = await mkdtemp(join(profile, "browser-"));
  const reservation = createServer();
  const port = await listen(reservation);
  await new Promise(resolve => reservation.close(resolve));
  const hidden = expectFailure || process.env.ASSISTANT_TEST_HIDDEN === "1";
  const app = spawn(binary, [], {
    cwd: profile,
    windowsHide: hidden,
    env: {
      ...process.env,
      ...environment,
      ...(expectFailure ? { ASSISTANT_TEST_HIDDEN: "1" } : {}),
      RUNVIL_ASSISTANT_DATA_DIR: relativeState ? "state" : join(profile, "state"),
      WEBVIEW2_USER_DATA_FOLDER: webview,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
    },
    stdio: "inherit",
  });
  const exited = once(app, "exit");
  cleanup.push(async () => {
    if (app.exitCode === null) app.kill();
    await exited;
  });
  if (expectFailure) {
    const [code] = await Promise.race([exited, delay(10000, ["timeout"], { ref: false })]);
    assert.equal(code, 1, "An invalid or locked profile must fail before opening a window");
    return { exitCode: code };
  }
  const browser = await attach(webview, app, port);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent("page");
  page.setDefaultTimeout(8000);
  await page.waitForURL("http://127.0.0.1:*/");
  const origin = page.url();
  // WebView2 can suspend animation frames while the window is covered.
  // The connection is independent of paint. Keep the same deadline and
  // report only startup state on failure, never credentials or user text.
  try {
    await page.waitForFunction(() => document.getElementById("connection")?.textContent === "",
      undefined, { polling: 100 });
  } catch (cause) {
    const state = await page.evaluate(() => {
      const status = document.getElementById("connection")?.textContent;
      return {
        ready: document.readyState, visibility: document.visibilityState,
        connected: status === "", missing: status === undefined,
        disconnected: status === "Disconnected",
      };
    }).catch(() => "window unavailable");
    throw new Error("Desktop did not connect: " + JSON.stringify(state), { cause });
  }
  return { page, async crash() {
    // Terminate only this fixture's child process, before graceful shutdown can
    // write a terminal event. Restart must use durable facts alone.
    app.kill();
    await exited;
    await browser.close();
  }, async close(useTitlebar = false) {
    // CloseMainWindow can only find a visible top-level window.
    if (useTitlebar || hidden) {
      try {
        await page.getByRole("button", { name: "Close window" }).click();
      } catch (error) {
        // Native Close can destroy the target before Playwright acknowledges
        // its pointer action. The listener and process checks below still
        // decide whether shutdown succeeded.
        if (!(error instanceof Error)
          || error.message.split("\n")[0] !== "locator.click: Target page, context or browser has been closed"
          || !error.message.split("\n").some(line => line.trim() === "- performing click action")
          || !page.isClosed()) throw error;
      }
    } else {
      execFileSync("powershell.exe", ["-NoProfile", "-Command",
        `if (-not (Get-Process -Id ${app.pid}).CloseMainWindow()) { exit 1 }`],
        { windowsHide: true });
    }
    // Check the same four-second shutdown deadline independently of the
    // time Windows takes to release WebView2 and report the process exit.
    const waitForExit = () => Promise.race([exited, delay(4000, ["timeout"], { ref: false })]);
    const [first] = await waitForExit();
    const state = page.isClosed() ? "webview closed" : "webview attached";
    await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(3500) }),
      error => error.cause?.code === "ECONNREFUSED",
      "Assistant listener should be closed (" + state + ")");
    const [code] = first === "timeout" ? await waitForExit() : [first];
    assert.equal(code, 0, "Assistant process exit after listener stopped (" + state + ")");
    await browser.close();
  } };
}

// A scenario owns its profile across all of its launches.
async function desktop(t, environment) {
  const profile = await mkdtemp(join(tmpdir(), "runvil-assistant-"));
  const cleanup = [];
  t.after(async () => {
    for (const stop of cleanup) await stop();
    await rm(profile, { force: true, recursive: true, maxRetries: 5, retryDelay: 150 });
  });
  const binary = await executable(profile);
  const env = environment(profile);
  return { profile, launch: options => start(cleanup, profile, env, binary, options) };
}

export async function session(t) {
  const fixture = await provider(t);
  const isolated = await desktop(t, profile => ({
    RUNVIL_CREDENTIALS_DIR: join(profile, "vault"),
    OPENROUTER_BASE_URL: fixture.url,
    OPENROUTER_API_KEY: "sk-or-test-only",
    NO_PROXY: "127.0.0.1,localhost",
  }));
  return { ...isolated, fixture };
}

// Construct complete current-format saved state for isolated desktop profiles.
export function savedState(state) {
  return {
    ...state,
    appearance: { theme: "dark", sendKey: "enter", hidePinned: false, hideProjects: false,
      pinnedProjects: [], ...state.appearance },
    items: state.items.map(item => ({ id: crypto.randomUUID(), pinned: false, ...item })),
  };
}

// Only the separate, opt-in live runner may use the user's Runvil settings.
export async function liveSession(t) {
  return desktop(t, () => ({}));
}

export async function chooseModel(page) {
  await page.getByTitle("Select model").click();
  await page.getByRole("textbox", { name: "Runvil model" }).fill("openrouter/vendor/fixture");
  await page.getByRole("button", { name: "Use model" }).click();
}
