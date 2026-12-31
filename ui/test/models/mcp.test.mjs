import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseModel, session } from "../desktop.mjs";

async function mcpServer(t, profile, { onCall, names = ["greet"], serverName = "demo", details = "" } = {}) {
  assert.ok(!Object.hasOwn(process.env, "RUNVIL_ASSISTANT_TEST_ONLY_MCP_HOST"));
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const message = JSON.parse(Buffer.concat(chunks));
    requests.push(message);
    if (message.method === "tools/call" && typeof message.params.arguments?.who !== "string") {
      const error = { code: -32602, message: "private-server-message", data: { reason: "private-parameter-details" } };
      return res.writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, error }));
    }
    if (message.method === "tools/call" && onCall) await onCall();
    const result = {
      "server/discover": {
        resultType: "complete", supportedVersions: ["2026-07-28"],
        capabilities: { tools: {} }, ttlMs: 0, cacheScope: "private",
        _meta: { "io.modelcontextprotocol/serverInfo": { name: "demo", version: "1" } },
        instructions: "Private server instructions",
      },
      "tools/list": { tools: names.map(name => ({
        name, description: "Greet using " + name + details, inputSchema: {
          type: "object", properties: { who: { type: "string" } }, required: ["who"],
        },
      })) },
      "tools/call": { content: [{ type: "text", text: "Welcome Ada" }] },
    }[message.method];
    if (!result) return res.writeHead(400).end();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const seed = fileURLToPath(new URL("../../../target/debug/examples/mcp-fixture.exe", import.meta.url));
  execFileSync(seed, [join(profile, "vault"), String(server.address().port), serverName], { windowsHide: true });
  return requests;
}

const field = (card, label) => card.locator("dt").filter({ hasText: new RegExp("^" + label + "$") }).locator("+ dd");
const permission = page => page.getByRole("region", { name: /^Permission requested · / });
const dynamic = (toolName, args) => ({ name: "CallDynamicTool", args: { toolName, arguments: args } });
const discovered = fixture => JSON.parse(JSON.parse(fixture.exchanges.at(-1).messages
  .filter(message => message.role === "tool").at(-1).content).untrusted_tool_output);

function assertExchange(fixture, expected) {
  const messages = fixture.exchanges.at(-1).messages;
  const index = messages.findLastIndex(message => message.role === "assistant" && message.tool_calls?.length);
  const calls = messages[index].tool_calls;
  assert.deepEqual(calls.map(call => ({ name: call.function.name, args: JSON.parse(call.function.arguments) })), expected);
  assert.deepEqual(messages.slice(index + 1).map(message => [message.role, message.tool_call_id]),
    calls.map(call => ["tool", call.id]));
}

async function selectServer(page, name = "demo") {
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}

async function send(page, text) {
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill(text);
  await prompt.press("Enter");
}

test("opaque MCP aliases use plugin-supplied consent descriptions and exact arguments", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const names = ["contacts.read", "contacts.write", "contacts_read"];
  const requests = await mcpServer(t, profile, { names });
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await selectServer(page);
  fixture.requestTools({ name: "GetDynamicTools", args: {} });
  await send(page, "Discover tools");
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const tools = fixture.exchanges[0].tools.map(entry => entry.function);
  assert.ok(tools.some(tool => tool.name === "Read"));
  assert.ok(tools.some(tool => tool.name === "GetDynamicTools"));
  assert.ok(tools.some(tool => tool.name === "CallDynamicTool"));
  assert.ok(tools.every(tool => !tool.name.startsWith("mcp_")));
  const listing = discovered(fixture);
  assertExchange(fixture, [{ name: "GetDynamicTools", args: {} }]);
  const aliases = names.map(name => listing.find(tool => tool.description === "Greet using " + name).tool);
  assert.equal(new Set(aliases).size, names.length);
  assert.ok(listing.every(tool => !Object.hasOwn(tool, "inputSchema")));
  assert.equal(await permission(page).count(), 0);
  assert.equal(requests.filter(request => request.method === "tools/call").length, 0);
  assert.doesNotMatch(JSON.stringify(tools), /Private server instructions|127\.0\.0\.1/);
  fixture.finish(" discovered");
  await answer.getByText("Hello discovered", { exact: true }).waitFor();
  await selectServer(page);
  fixture.requestTools({ name: "GetDynamicTools", args: { toolName: aliases[0] } });
  await send(page, "Inspect the read tool schema");
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(discovered(fixture).tool, aliases[0]);
  assert.deepEqual(discovered(fixture).inputSchema.required, ["who"]);
  assertExchange(fixture, [{ name: "GetDynamicTools", args: { toolName: aliases[0] } }]);
  assert.equal(await permission(page).count(), 0);
  fixture.finish(" inspected");
  await answer.getByText("Hello inspected", { exact: true }).waitFor();
  const args = { who: "Ada", literal: "two  spaces and \\ escapes" };
  fixture.requestTools(dynamic(aliases[1], args), dynamic(aliases[0], args));
  await selectServer(page);
  await send(page, "Use only the read tool");
  const card = permission(page);
  await field(card, "Tool").getByText("contacts.write", { exact: true }).waitFor();
  assert.equal(await field(card, "Action").innerText(), "mcp.call");
  assert.equal(await field(card, "Target").innerText(), "demo");
  assert.deepEqual(JSON.parse(await field(card, "Arguments").innerText()), args);
  await card.getByRole("button", { name: "Deny", exact: true }).click();
  await field(card, "Tool").getByText("contacts.read", { exact: true }).waitFor();
  assert.equal(requests.filter(request => request.method === "tools/call").length, 0);
  await card.getByRole("button", { name: "Allow once", exact: true }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(requests.filter(request => request.method === "tools/call").map(request => [request.params.name, request.params.arguments]), [["contacts.read", args]]);
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages), /untrusted_tool_output.*Welcome Ada/s);
  assertExchange(fixture, [dynamic(aliases[1], args), dynamic(aliases[0], args)]);
  fixture.finish(" found");
  await answer.getByText("Hello found", { exact: true }).waitFor();
  const row = page.locator("article").last();
  await row.getByText(/^Worked for /).click();
  await row.getByText("Declined · CallDynamicTool", { exact: true }).click();
  await row.getByText("Permission denied", { exact: true }).waitFor();
  await desktop.close(true);
});

test("a large MCP catalog is discovered without advertising every tool schema", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const names = Array.from({ length: 65 }, (_, i) => "greet_" + i);
  const requests = await mcpServer(t, profile, { names, details: " description".repeat(100) });
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const article = page.locator("article").last();
  await selectServer(page);
  fixture.requestTools({ name: "GetDynamicTools", args: { pattern: "greet_64$" } });
  await send(page, "Find the last greeting tool");
  await article.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list"]);
  assert.equal(fixture.exchanges.length, 2);
  const { tools } = fixture.exchanges[0];
  assert.ok(tools.every(tool => !tool.function.name.startsWith("mcp_")));
  assert.ok(Buffer.byteLength(JSON.stringify(tools)) < 64 * 1024);
  const [last] = discovered(fixture);
  assert.equal(last.tool, "mcp_demo__greet_64");
  assert.equal(await permission(page).count(), 0);
  fixture.finish(" discovered");
  await article.getByText("Hello discovered", { exact: true }).waitFor();
  await selectServer(page);
  fixture.requestTools(dynamic(last.tool, { who: "Ada" }));
  await send(page, "Use the last greeting tool");
  const card = permission(page);
  await field(card, "Tool").getByText("greet_64", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once", exact: true }).click();
  await article.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(requests.filter(r => r.method === "tools/call").map(r => r.params.name), ["greet_64"]);
  fixture.finish(" greeted");
  await article.getByText("Hello greeted", { exact: true }).waitFor();
  await desktop.close(true);
});

test("a server rejection keeps its failure private and a correction requests new consent", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const requests = await mcpServer(t, profile);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await selectServer(page);
  fixture.requestTools(dynamic("mcp_demo__greet", {}));
  await send(page, "Greet Ada");
  const card = permission(page);
  await card.waitFor();
  assert.deepEqual(JSON.parse(await field(card, "Arguments").innerText()), {});
  fixture.requestTools(dynamic("mcp_demo__greet", { who: "Ada" }));
  await card.getByRole("button", { name: "Allow once" }).click();
  await field(card, "Arguments").getByText(/Ada/).waitFor();
  assert.deepEqual(requests.filter(r => r.method === "tools/call").map(r => r.params.arguments), [{}]);
  const failed = fixture.exchanges[1].messages.filter(message => message.role === "tool").at(-1);
  assert.match(failed.content, /rejected the arguments/);
  assert.doesNotMatch(failed.content, /private-server-message|private-parameter-details/);
  await card.getByRole("button", { name: "Allow once" }).click();
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(requests.filter(r => r.method === "tools/call").map(r => r.params.arguments), [{}, { who: "Ada" }]);
  fixture.finish(" greeted");
  await answer.getByText("Hello greeted", { exact: true }).waitFor();
  await desktop.close(true);
});

test("only the selected MCP server connects and every call needs its own approval", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const requests = await mcpServer(t, profile);
  const desktop = await launch();
  const { page } = desktop;
  const listings = [];
  let onlyBroken = false;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      if (event.kind === "mcpServers") {
        listings.push(event);
        if (onlyBroken) return socket.send(JSON.stringify({
          ...event, servers: event.servers.filter(server => server.configurationError),
        }));
      }
      socket.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  const editor = page.locator("#prompt");
  const picker = page.getByRole("button", { name: "MCP servers", exact: true });
  const menu = page.locator("#mcp-menu");
  const broken = menu.getByRole("menuitemradio", { name: "broken", exact: true });
  const demo = menu.getByRole("menuitemradio", { name: "demo", exact: true });
  const chip = page.locator("#mcp-selected");
  const review = permission(page);
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const send = async text => {
    await editor.fill(text);
    await editor.press("Enter");
  };
  await chooseModel(page);
  await page.setViewportSize({ width: 390, height: 758 });
  await editor.fill("Say hello");
  await picker.click();
  await demo.waitFor();
  assert.equal(await menu.getByRole("menuitemradio").count(), 2);
  assert.ok(await broken.isDisabled());
  assert.ok(await broken.getByText("Check settings in Runvil", { exact: true }).isVisible());
  assert.ok(await demo.isEnabled());
  assert.ok(await demo.evaluate(item => item === document.activeElement));
  await page.keyboard.press("ArrowUp");
  assert.ok(await demo.evaluate(item => item === document.activeElement));
  assert.equal(listings.length, 1);
  assert.deepEqual(listings[0].servers, [
    { name: "broken", configurationError: true },
    { name: "demo", configurationError: false },
  ]);
  // The synthetic credential and its masked hint both end in z9QX.
  const privateDetails = /https?:\/\/|127\.0\.0\.1|RUNVIL_ASSISTANT_TEST_ONLY_MCP_HOST|Authorization|Bearer|z9QX/i;
  assert.doesNotMatch(JSON.stringify(listings[0]), privateDetails);
  assert.doesNotMatch(await menu.evaluate(node => node.outerHTML), privateDetails);
  const bounds = await menu.boundingBox();
  assert.ok(bounds.y + bounds.height <= (await editor.boundingBox()).y);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../mcp-menu.png"), scale: "css" });
  }
  assert.equal(await editor.inputValue(), "Say hello");
  assert.ok(await chip.isHidden());
  assert.equal(requests.length, 0);
  assert.equal(fixture.exchanges.length, 0);
  await page.keyboard.press("Escape");
  await demo.waitFor({ state: "hidden" });
  assert.ok(await picker.evaluate(button => document.activeElement === button));
  onlyBroken = true;
  await picker.press("Enter");
  await menu.getByText("No MCP servers available", { exact: true }).waitFor();
  assert.ok(await broken.isDisabled());
  assert.ok(await page.locator("#mcp-explanation").isHidden());
  await page.keyboard.press("ArrowDown");
  assert.ok(await menu.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "Say hello");
  assert.equal(requests.length, 0);
  onlyBroken = false;
  await picker.press("Enter");
  await demo.waitFor();
  assert.ok(await page.locator("#mcp-explanation").isVisible());
  await page.keyboard.press("Enter");
  await chip.getByText("demo").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("button", { name: "Remove MCP server" }).click();
  assert.ok(await chip.isHidden());
  await picker.click();
  await demo.click();
  await page.setViewportSize({ width: 1121, height: 758 });
  assert.equal(requests.length, 0);
  assert.equal(fixture.exchanges.length, 0);
  const tool = "mcp_demo__greet";
  const skip = { who: "Skip", "wh\u200bo": "Zoë\u2060東京", "who\u{e0061}": "🦀\u{e0020}" };
  const args = { who: "Ada" };
  fixture.requestCommands({ mcpTool: tool, args: skip }, { mcpTool: tool, args });
  await editor.press("Enter");
  await review.waitFor();
  assert.ok(await chip.isHidden());
  assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list"]);
  const offered = fixture.exchanges[0].tools.map(tool => tool.function.name);
  assert.ok(!offered.some(name => name.startsWith("mcp")));
  assert.ok(offered.includes("GetDynamicTools") && offered.includes("CallDynamicTool"));
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].tools), /Private server instructions|127\.0\.0\.1/);
  assert.match(await review.innerText(), /demo.*greet/s);
  const displayed = await field(review, "Arguments").innerText();
  assert.deepEqual(JSON.parse(displayed), skip);
  await review.getByRole("button", { name: "Deny" }).click();
  await field(review, "Arguments").getByText(/Ada/).waitFor();
  assert.deepEqual(JSON.parse(await field(review, "Arguments").textContent()), args);
  assert.equal(requests.length, 2);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../mcp.png"), scale: "css" });
  }
  await review.getByRole("button", { name: "Allow once" }).click();
  await live();
  assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list", "tools/call"]);
  assert.equal(requests[2].params.name, "greet");
  assert.deepEqual(requests[2].params.arguments, args);
  const followUp = JSON.stringify(fixture.exchanges[1].messages);
  assert.match(followUp, /untrusted_tool_output.*Welcome Ada/is);
  assert.doesNotMatch(followUp, /Private server instructions|127\.0\.0\.1/);
  fixture.finish(" done");
  await page.locator(".answer").getByText("Hello done", { exact: true }).waitFor();
  await send("Next turn");
  await live();
  assert.ok(!fixture.exchanges[2].tools.some(entry => entry.function.name === tool));
  assert.equal(requests.length, 3);
  fixture.finish(" again");
  await page.locator(".answer").getByText("Hello again", { exact: true }).waitFor();

  // Reuse the live chat's transport across an unselected turn and Stop.
  // Explicit selections let the plugin revalidate this legacy catalog.
  // Even an identical call still needs a separate decision each time.
  const repeat = async (text, listings) => {
    await picker.click();
    await demo.click();
    fixture.requestCommands({ mcpTool: tool, args });
    await send(text);
    await field(review, "Arguments").getByText(/Ada/).waitFor();
    assert.deepEqual(requests.filter(r => r.method !== "tools/list").map(r => r.method), ["server/discover", "tools/call"]);
    assert.equal(requests.filter(r => r.method === "tools/list").length, listings);
  };
  await repeat("Try again", 2);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await review.waitFor({ state: "hidden" });
  await page.locator("article").last().getByText("Stopped", { exact: true }).waitFor();
  // ToolStarted marks invocation, not first effect. The generic UI cannot
  // infer what a plugin did before its question; prove no remote redispatch.
  assert.equal(requests.filter(request => request.method === "tools/call").length, 1);
  await repeat("Continue", 3);
  await review.getByRole("button", { name: "Allow once" }).click();
  await live();
  assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list", "tools/call", "tools/list", "tools/list", "tools/call"]);
  fixture.finish(" reused");
  await page.locator(".answer").getByText("Hello reused", { exact: true }).waitFor();
  await desktop.close(true);
});

test("MCP and local tools share generic activity rows", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const requests = await mcpServer(t, profile);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.locator("#selected").getByText("note.txt").waitFor();
  await selectServer(page);
  fixture.requestTools(dynamic("mcp_demo__greet", { who: "Ada" }), { name: "Read", args: { path: "/note.txt" } });
  await send(page, "Greet and check the attachment");
  const card = permission(page);
  await field(card, "Action").getByText("mcp.call", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await field(card, "Action").getByText("files.read", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done");
  await page.locator(".answer").getByText("Hello done", { exact: true }).waitFor();
  const row = page.locator("article").last();
  await row.getByText(/^Worked for /).click();
  await row.locator(".tool-group > summary").click();
  await row.getByText("Completed · CallDynamicTool", { exact: true }).click();
  await row.getByText("Welcome Ada", { exact: true }).waitFor();
  await row.getByText("Completed · Read", { exact: true }).click();
  await row.locator(".output").getByText("hello", { exact: true }).waitFor();
  assert.equal(requests.filter(r => r.method === "tools/call").length, 1);
  await desktop.close(true);
});

async function delayedGreeting(t) {
  const invoked = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  const { profile, fixture, launch } = await session(t);
  const requests = await mcpServer(t, profile, {
    onCall() {
      invoked.resolve();
      return release.promise;
    },
  });
  return { fixture, requests, desktop: await launch(), invoked: invoked.promise, release: release.resolve };
}

test("reconnect shows the approved MCP call still running without asking or invoking it again", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, requests, desktop, invoked, release } = await delayedGreeting(t);
  const { page } = desktop;
  const started = Promise.withResolvers();
  const resumed = Promise.withResolvers();
  let drop;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    drop = () => Promise.all([socket.close(), server.close()]);
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      socket.send(frame);
      if (event.kind === "started") started.resolve(event);
      if (event.kind === "resumed" && event.resume) resumed.resolve(event.resume);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "demo" }).click();
  const args = { who: "Ada" };
  fixture.requestCommands({ mcpTool: "mcp_demo__greet", args });
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Greet Ada");
  await prompt.press("Enter");
  const card = page.locator(".approval");
  const running = card.getByText("Running CallDynamicTool", { exact: true });
  try {
    await card.getByRole("button", { name: "Allow once" }).click();
    // Both the server signal and the actual call must precede the disconnect.
    const [event] = await Promise.all([started.promise, invoked]);
    assert.equal(event.step, 1);
    await running.waitFor();
    await drop();
    const resume = await resumed.promise;
    assert.equal(resume.id, event.id);
    assert.equal(resume.approval, null);
    await running.waitFor();
    assert.match(await card.innerText(), /CallDynamicTool/);
    assert.equal(await page.getByRole("button", { name: /^(Allow once|Deny)$/ }).count(), 0);
    assert.equal(fixture.exchanges.length, 1);
  } finally {
    release();
  }
  const answer = page.locator(".answer");
  await answer.getByText("Hello", { exact: true }).waitFor();
  await running.waitFor({ state: "hidden" });
  assert.match(JSON.stringify(fixture.exchanges[1].messages), /Welcome Ada/);
  fixture.finish(" done");
  await answer.getByText("Hello done", { exact: true }).waitFor();
  assert.equal(await page.getByText(/Outcome unknown/).count(), 0);
  assert.equal(fixture.exchanges.length, 2);
  assert.deepEqual(requests.map(request => request.method), ["server/discover", "tools/list", "tools/call"]);
  assert.equal(requests[2].params.name, "greet");
  assert.deepEqual(requests[2].params.arguments, args);
  await desktop.close(true);
});

test("replay a stopped MCP call with an unknown outcome and no second dispatch", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, requests, desktop, invoked, release } = await delayedGreeting(t);
  const { page } = desktop;
  const stopped = Promise.withResolvers();
  const decisions = [];
  let interrupted = false;
  let resume;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "decide") decisions.push(command.step);
      server.send(frame);
    });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      if (event.kind === "resumed") resume = event.resume;
      // Lose the terminal frame so reload has to reconstruct the entire turn.
      if (event.kind === "stopped" && !interrupted) {
        interrupted = true;
        stopped.resolve(event.id);
      } else client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "demo" }).click();
  const args = { who: "Ada" };
  fixture.requestTools(dynamic("mcp_demo__greet", args));
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Run a check and greet Ada");
  await prompt.press("Enter");
  const card = page.locator(".approval");
  const allow = card.getByRole("button", { name: "Allow once" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await field(card, "Arguments").getByText(/Ada/).waitFor();
  await allow.click();
  await Promise.all([invoked, card.getByText("Running CallDynamicTool", { exact: true }).waitFor()]);
  await stop.click();
  const id = await stopped.promise;
  release();
  await page.reload();

  const turn = page.locator("article").last();
  await turn.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(resume.id, id);
  assert.equal(resume.approval, null);
  const title = "Outcome unknown · CallDynamicTool";
  const warning = "The tool may have made changes. Check before retrying.";
  await turn.getByText(warning, { exact: true }).waitFor();
  await turn.getByRole("button", { name: "Show all activity", exact: true }).click();
  const details = field(turn, "Arguments");
  await details.waitFor();
  assert.deepEqual(JSON.parse(await details.textContent()), args);
  assert.doesNotMatch(await turn.textContent(), /Welcome Ada|Calling MCP tool/);
  assert.equal(await card.count(), 0);
  assert.equal(await turn.getByRole("button", { name: /Retry|Try again|Allow|Deny/ }).count(), 0);
  await turn.getByRole("button", { name: "Collapse activity", exact: true }).click();
  assert.ok(await details.isHidden());
  assert.ok(await turn.getByText(warning, { exact: true }).isVisible());
  await turn.getByText(title, { exact: true }).click();
  await details.waitFor();

  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Copy as Markdown", exact: true }).click();
  await page.getByText("Copied conversation as Markdown", { exact: true }).waitFor();
  const markdown = await page.evaluate(() => window.copied);
  for (const text of [title, warning]) assert.equal(markdown.split(text).length, 2);
  assert.doesNotMatch(markdown, /"who"|Welcome Ada/);
  assert.deepEqual(decisions, [1]);
  assert.equal(fixture.exchanges.length, 1);
  const calls = requests.filter(request => request.method === "tools/call");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.name, "greet");
  assert.deepEqual(calls[0].params.arguments, args);
  await desktop.close(true);
});

test("editing and stopping a queued message preserves an MCP selection for the next manual send", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const requests = await mcpServer(t, profile);
  const desktop = await launch();
  const { page } = desktop;
  const prompt = page.locator("#prompt");
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const list = page.getByRole("region", { name: "Queued messages" });
  const chip = page.locator("#mcp-selected");
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await chooseModel(page);
  await prompt.fill("First request");
  await prompt.press("Enter");
  await live();
  await prompt.fill("Queued request");
  await prompt.press("Control+Enter");
  await stop.click();
  await list.getByText("Queue paused because you interrupted").waitFor();
  assert.equal(await prompt.inputValue(), "First request");
  await prompt.fill("");
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "demo" }).click();
  await chip.getByText("demo").waitFor();

  await prompt.press("ArrowUp");
  assert.equal(await prompt.inputValue(), "Queued request");
  assert.ok(await chip.isHidden());
  await prompt.press("Control+z");
  await chip.getByText("demo").waitFor();
  assert.equal(await prompt.inputValue(), "");
  await list.getByRole("button", { name: "Resume" }).click();
  await page.locator(".question").last().getByText("Queued request", { exact: true }).waitFor();
  await live();
  await stop.click();
  await page.locator("article").last().getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "");
  assert.ok(await chip.getByText("demo").isVisible());
  assert.equal(fixture.exchanges.length, 2);
  assert.ok(!fixture.exchanges[1].tools.some(tool => tool.function.name.startsWith("mcp")));
  assert.equal(requests.length, 0);
  await desktop.close(true);
});

test("the MCP picker explains how to add or enable a server without touching the draft", {
  skip: process.platform !== "win32", timeout: 30000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 390, height: 758 });
  const prompt = page.locator("#prompt");
  const trigger = page.locator("#mcp");
  const menu = page.getByRole("menu", { name: "MCP servers" });
  await prompt.fill("Still local");
  await trigger.click();
  await menu.getByRole("status").filter({ hasText: /Add or enable one in Runvil/ }).waitFor();
  assert.equal(await menu.getByRole("menuitemradio").count(), 0);
  assert.ok(await page.locator("#mcp-explanation").isHidden());
  assert.ok(await menu.evaluate(node => node.getAttribute("aria-describedby") === node.querySelector("[role=status]").id
    && node.scrollWidth <= node.clientWidth));
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await trigger.evaluate(node => document.activeElement === node));
  assert.equal(await prompt.inputValue(), "Still local");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
