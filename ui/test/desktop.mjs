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
    return fileURLToPath(new URL("../../target/debug/rv-assistant.exe", import.meta.url));
  }
  const archive = fileURLToPath(new URL("../../target/runvil-assistant-windows.zip", import.meta.url));
  const folder = join(profile, "Runvil Assistant");
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
    "[System.IO.Compression.ZipFile]::ExtractToDirectory($env:TEST_PACKAGE, $env:TEST_FOLDER)"],
  { windowsHide: true, env: { ...process.env, TEST_PACKAGE: archive, TEST_FOLDER: folder } });
  assert.deepEqual(await readdir(folder), ["rv-assistant.exe"]);
  const binary = join(folder, "rv-assistant.exe");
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

const GATEWAY_TOKEN = "test-gateway-token";

function toModelEntry(server, raw) {
  if (raw.object === "model" && raw.runvil) return raw;
  const name = raw.id;
  const limits = [raw.context_length, raw.top_provider?.context_length]
    .filter(value => typeof value === "number" && value > 0);
  const context = limits.length ? Math.min(...limits) : null;
  const rawEfforts = raw.reasoning?.supported_efforts ?? [];
  const hasNone = rawEfforts.includes("none");
  const effort_levels = rawEfforts.filter(level => level !== "none");
  const thinking = hasNone || raw.reasoning?.required === false
    ? "switchable"
    : raw.reasoning?.required === true
    ? "always"
    : null;
  return {
    id: `${server}/${name}`,
    object: "model",
    owned_by: server,
    runvil: {
      id: { server, name },
      kind: "chat",
      description: `Fixture model ${server}/${name}`,
      context,
      controls: { tools: "supported" },
      thinking,
      provider: server,
      max_output: null,
      default_temperature: null,
      images: true,
      parallel_tool_calls: true,
      effort_levels,
      default_effort: null,
      adaptive_thinking: false,
      voices: [],
    },
  };
}

function toModelsList(server, entries) {
  return { object: "list", data: entries.map(entry => toModelEntry(server, entry)) };
}

function formatListingPayload(server, raw) {
  if (typeof raw !== "string") return raw;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.data) && parsed.object !== "list") {
      return JSON.stringify(toModelsList(server, parsed.data));
    }
  } catch { /* forward malformed test payload as-is */ }
  return raw;
}

function encodeSseFrame(frame) {
  return `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`;
}

function textDeltaFrame(text) {
  return {
    type: "event",
    data: { type: "block_delta", at: { message: 0, block: 0 }, piece: { text } },
  };
}

function reasoningDeltaFrame(text) {
  return {
    type: "event",
    data: { type: "block_delta", at: { message: 0, block: 0 }, piece: { reasoning: text } },
  };
}

function gatewayErrorEnvelope(status, detail = "") {
  const message = "sensitive test error: should never appear " + detail;
  const facts = { http_status: status };
  let code = "rejected";
  if (status === 401 || status === 403) {
    code = "unavailable";
    facts.reason = "provider_rejected_key";
  } else if (status === 429) {
    code = detail.includes("insufficient_quota") ? "quota_exhausted" : "rate_limited";
  } else if (detail.includes("context_length_exceeded")) {
    code = "context_overflow";
  }
  return { error: { code, message, prose: "Fixture provider failure.", facts } };
}

function normalizeMessages(items = []) {
  return items.map(item => {
    const blocks = item.blocks ?? [];
    if (item.role === "tool") {
      const reply = blocks.find(block => block.type === "tool_reply");
      const content = reply
        ? (reply.content ?? []).filter(part => part.type === "text").map(part => part.text).join("\n")
        : "";
      return { role: "tool", tool_call_id: reply?.call_id, content, blocks };
    }
    const text = blocks.filter(block => block.type === "text").map(block => block.text).join("\n");
    const calls = blocks.filter(block => block.type === "tool_call").map(call => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
    }));
    return {
      role: item.role,
      content: text,
      ...(calls.length ? { tool_calls: calls } : {}),
      blocks,
    };
  });
}

function makeResponseAdapter(res, modelName, stream, state) {
  state.toolCalls ??= new Map();
  const parseLegacyData = raw => {
    if (typeof raw !== "string") return null;
    for (const line of raw.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload);
        if (Array.isArray(parsed.choices)) return parsed;
      } catch { /* fall through */ }
    }
    return null;
  };
  const isLegacyDone = raw =>
    typeof raw === "string" && raw.split("\n").some(line => line.trim() === "data: [DONE]");
  const accumulateToolCalls = calls => {
    if (!Array.isArray(calls)) return;
    for (const call of calls) {
      const index = typeof call.index === "number" ? call.index : state.toolCalls.size;
      let entry = state.toolCalls.get(index);
      if (!entry) {
        entry = { id: "", name: "", arguments: "" };
        state.toolCalls.set(index, entry);
      }
      if (typeof call.id === "string" && call.id) entry.id = call.id;
      if (typeof call.function?.name === "string" && call.function.name) {
        entry.name = call.function.name;
      }
      if (typeof call.function?.arguments === "string") {
        entry.arguments += call.function.arguments;
      }
    }
  };
  return {
    get destroyed() { return res.destroyed; },
    destroy() { return res.destroy(); },
    write(raw) {
      const legacy = parseLegacyData(raw);
      if (!legacy) return res.write(raw);
      state.sawLegacy = true;
      const choice = legacy.choices[0] ?? {};
      const delta = choice.delta ?? {};
      if (choice.finish_reason != null) state.finishReason = choice.finish_reason;
      if (legacy.usage) state.usage = legacy.usage;
      if (typeof delta.reasoning_content === "string") {
        state.reasoning += delta.reasoning_content;
        res.write(encodeSseFrame(reasoningDeltaFrame(delta.reasoning_content)));
      }
      if (typeof delta.content === "string") {
        state.text += delta.content;
        res.write(encodeSseFrame(textDeltaFrame(delta.content)));
      }
      if (Array.isArray(delta.tool_calls)) {
        accumulateToolCalls(delta.tool_calls);
        for (const call of delta.tool_calls) {
          const fragment = call.function?.arguments ?? "";
          res.write(encodeSseFrame({
            type: "event",
            data: { type: "argument_delta", at: { message: 0, block: 1 }, fragment },
          }));
        }
      }
      return true;
    },
    end(raw) {
      const legacy = parseLegacyData(raw);
      if (!legacy && !(state.sawLegacy && isLegacyDone(raw))) return res.end(raw);
      const choice = legacy?.choices[0] ?? {};
      const delta = choice.delta ?? {};
      const blocks = [];
      if (typeof delta.reasoning_content === "string") state.reasoning += delta.reasoning_content;
      if (state.reasoning) blocks.push({ type: "reasoning", text: state.reasoning });
      if (typeof delta.content === "string") state.text += delta.content;
      if (state.text) blocks.push({ type: "text", text: state.text });
      accumulateToolCalls(delta.tool_calls);
      for (const [, call] of [...state.toolCalls.entries()].sort((a, b) => a[0] - b[0])) {
        blocks.push({
          type: "tool_call",
          id: call.id,
          name: call.name,
          arguments: call.arguments ? JSON.parse(call.arguments) : {},
          executor: "client",
        });
      }
      const usage = legacy?.usage ?? state.usage;
      const response = {
        model: modelName,
        output: [{ role: "assistant", blocks }],
        stop_reason: choice.finish_reason ?? state.finishReason ?? "stop",
        ...(usage ? { usage } : {}),
      };
      return stream
        ? res.end(encodeSseFrame({ type: "response", data: response }))
        : res.end(JSON.stringify(response));
    },
  };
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
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.headers.authorization !== "Bearer " + GATEWAY_TOKEN) {
      res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({
        error: {
          code: "unavailable",
          message: "missing or invalid bearer token",
          prose: "Authentication with the local Runvil daemon failed.",
          facts: { http_status: 401 },
        },
      }));
      return;
    }
    if (req.method === "GET" && url.pathname === "/v1/models") {
      const providerId = url.searchParams.get("provider");
      const discover = url.searchParams.get("discover") !== "false";
      if (!providerId) {
        const list = toModelsList("openrouter", [{ id: "vendor/fixture" }]);
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(list));
        return;
      }
      if (!discover) {
        res.writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify({ object: "list", data: [] }));
        return;
      }
      const listing = {
        end(payload) { res.end(formatListingPayload(providerId, payload)); },
      };
      listings.push(listing);
      if (listings.length === 1) {
        res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({
          error: {
            code: "rejected",
            message: "private catalog error",
            prose: "Catalog request rejected.",
          },
        }));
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
        res.writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(toModelsList(providerId, data)));
      }
      return;
    }
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const wire = JSON.parse(Buffer.concat(body));
    const modelName = wire.model?.name ?? "";
    const stream = Boolean(wire.stream);
    const state = {
      text: "",
      reasoning: "",
      toolCalls: new Map(),
      sawLegacy: false,
      finishReason: null,
      usage: null,
      rawRes: res,
      modelName,
      stream,
    };
    const exchange = {
      path: url.pathname,
      model: modelName,
      server: wire.model?.server,
      messages: normalizeMessages(wire.messages),
      tools: (wire.tools ?? []).map(tool => ({
        ...tool,
        function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
      })),
      options: wire.options,
      max_tokens: wire.options?.max_tokens,
      max_completion_tokens: undefined,
      reasoning: wire.options?.effort ? { effort: wire.options.effort } : undefined,
      reasoning_effort: wire.options?.thinking === "disabled" ? "none" : wire.options?.effort,
      wire,
      _state: state,
      res: makeResponseAdapter(res, modelName, stream, state),
    };
    exchanges.push(exchange);
    if (failNext) {
      const { status, detail } = failNext;
      failNext = undefined;
      res.writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify(gatewayErrorEnvelope(status, detail)));
      return;
    }
    res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" });
    if (commands.length) {
      const blocks = [];
      if (progress) {
        if (stream) res.write(encodeSseFrame(textDeltaFrame(progress)));
        blocks.push({ type: "text", text: progress });
        progress = undefined;
      }
      commands.forEach((command, index) => {
        const name = command.name
          ? command.name
          : command.mcpTool
          ? "CallDynamicTool"
          : "pattern" in command ? "Grep"
          : "glob_pattern" in command ? "Glob"
          : "target_directory" in command ? "ListDir"
          : "Read";
        const args = command.name
          ? command.args
          : command.mcpTool
          ? { toolName: command.mcpTool, arguments: command.args }
          : command;
        blocks.push({
          type: "tool_call",
          id: "call" + index,
          name,
          arguments: args,
          executor: "client",
        });
      });
      commands = [];
      const response = {
        model: modelName,
        output: [{ role: "assistant", blocks }],
        stop_reason: "tool_calls",
        usage: { prompt_tokens: 9950, completion_tokens: 50, total_tokens: 10000 },
      };
      if (stream) {
        res.end(encodeSseFrame({ type: "response", data: response }));
      } else {
        res.end(JSON.stringify(response));
      }
      return;
    }
    if (pauseNext) {
      pauseNext = false;
      res.flushHeaders();
    } else {
      state.text += "Hello";
      if (stream) res.write(encodeSseFrame(textDeltaFrame("Hello")));
    }
  });
  const port = await listen(server);
  t.after(() => { server.close(); server.closeAllConnections(); });
  return {
    url: "http://127.0.0.1:" + port,
    token: GATEWAY_TOKEN,
    exchanges,
    listings,
    requestTools(...tools) { commands = tools; },
    requestCommands(...scripts) { commands = scripts; },
    announce(message, ...scripts) { progress = message; commands = scripts; },
    pause() { pauseNext = true; },
    fail(status = 400, detail = "") { failNext = { status, detail }; },
    preview(content, exchange = exchanges.at(-1)) {
      exchange._state.text += content;
      if (exchange._state.stream) {
        exchange._state.rawRes.write(encodeSseFrame(textDeltaFrame(content)));
      }
    },
    finish(content = " <world>", tokens, reason = "stop", exchange = exchanges.at(-1)) {
      const state = exchange._state;
      if (content) {
        state.text += content;
        if (state.stream) state.rawRes.write(encodeSseFrame(textDeltaFrame(content)));
      }
      const blocks = [];
      if (state.reasoning) blocks.push({ type: "reasoning", text: state.reasoning });
      blocks.push({ type: "text", text: state.text });
      const response = {
        model: state.modelName,
        output: [{ role: "assistant", blocks }],
        stop_reason: reason,
        ...(tokens ? { usage: { prompt_tokens: tokens - 50, completion_tokens: 50, total_tokens: tokens } } : {}),
      };
      if (state.stream) {
        state.rawRes.end(encodeSseFrame({ type: "response", data: response }));
      } else {
        state.rawRes.end(JSON.stringify(response));
      }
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
    RUNVIL_GATEWAY_URL: fixture.url,
    RUNVIL_GATEWAY_TOKEN: fixture.token,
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
