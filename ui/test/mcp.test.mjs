import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseModel, session } from "./desktop.mjs";

async function mcpServer(t, profile, { onCall, names = ["greet"], serverName = "demo" } = {}) {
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
        name, description: "Greet a name", inputSchema: {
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
  const seed = fileURLToPath(new URL("../../target/debug/examples/mcp-fixture.exe", import.meta.url));
  execFileSync(seed, [join(profile, "vault"), String(server.address().port), serverName], { windowsHide: true });
  return requests;
}

test("similar MCP tools retain their original names from discovery through approval", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const names = ["contacts.read", "contacts.write", "contacts_read"];
  const requests = await mcpServer(t, profile, { names });
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const send = async text => {
    await page.getByRole("button", { name: "MCP servers", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "demo", exact: true }).click();
    const prompt = page.getByRole("textbox", { name: "Message" });
    await prompt.fill(text);
    await prompt.press("Enter");
  };
  await send("What contact tools are available?");
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const tools = fixture.exchanges[0].tools.map(entry => entry.function);
  assert.doesNotMatch(JSON.stringify(tools), /Private server instructions|127\.0\.0\.1/);
  // Take the wire names directly from the provider request. Aliases can be opaque.
  const aliases = names.map(name => {
    const matches = tools.filter(tool => tool.description === 'MCP tool "' + name + '". Greet a name');
    assert.equal(matches.length, 1);
    assert.deepEqual(matches[0].parameters.required, ["who"]);
    return matches[0].name;
  });
  assert.equal(new Set(aliases).size, names.length);
  fixture.finish(" discovered");
  await answer.getByText("Hello discovered", { exact: true }).waitFor();

  const args = { who: "Ada", "wh\u206ao": "Zoë\u{1d173}東京", "wh\\u206ao": "literal" };
  fixture.requestCommands({ mcpTool: aliases[1], args }, { mcpTool: aliases[0], args });
  await send("Use contacts.read only");
  const card = page.getByRole("region", { name: "MCP tool approval" });
  await card.getByText(/MCP server "demo" · Tool "contacts\.write"\./).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  await card.getByText(/MCP server "demo" · Tool "contacts\.read"\./).waitFor();
  const displayed = await card.locator("pre code").innerText();
  assert.ok(displayed.includes('"wh\\u206ao": "Zoë\\ud834\\udd73東京"'));
  assert.ok(displayed.includes('"wh\\\\u206ao": "literal"'));
  assert.deepEqual(JSON.parse(displayed), args);
  assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list"]);
  await card.getByRole("button", { name: "Allow once" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(requests.filter(r => r.method === "tools/call").map(r => [r.params.name, r.params.arguments]),
    [["contacts.read", args]]);
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages), /declined.*untrusted_mcp_output.*Welcome Ada/is);
  fixture.finish(" found");
  await answer.getByText("Hello found", { exact: true }).waitFor();
  const row = page.locator("article").last();
  await row.getByText(/^Worked for /).click();
  await row.getByText("Used demo integration", { exact: true }).click();
  const summary = row.getByText("demo · contacts.read", { exact: true });
  await summary.click();
  assert.equal(await summary.locator("..").locator(".shell-result > pre code").innerText(), displayed);
  await desktop.close(true);
});

test("MCP approvals distinguish spaces and literal escapes without rewriting a server or tool", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const serverName = "team  demo";
  const server = '"team\\u0020\\u0020demo"';
  const names = ["send now", "send\\u0020\\u0020now", "send  now"];
  const labels = ["send now", JSON.stringify(names[1]), '"send\\u0020\\u0020now"'];
  const requests = await mcpServer(t, profile, { serverName, names });
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const send = async text => {
    await page.getByRole("button", { name: "MCP servers", exact: true }).click();
    const choice = page.locator("#mcp-menu button:enabled");
    assert.equal(await choice.innerText(), server);
    await choice.click();
    assert.equal(await page.locator("#mcp-name").innerText(), server);
    await page.locator("#prompt").fill(text);
    await page.locator("#prompt").press("Enter");
  };
  await send("Discover tools");
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const tools = fixture.exchanges[0].tools.map(item => item.function);
  const args = { who: "Ada  Lee" };
  const calls = names.map(name => {
    const description = "MCP tool " + JSON.stringify(name) + ". Greet a name";
    return { mcpTool: tools.find(tool => tool.description === description).name, args };
  });
  assert.equal(new Set(calls.map(call => call.mcpTool)).size, names.length);
  fixture.finish(" discovered");
  await answer.getByText("Hello discovered", { exact: true }).waitFor();

  fixture.requestCommands(...calls);
  await send("Use only the tool with two spaces");
  const card = page.getByRole("region", { name: "MCP tool approval" });
  const detail = index => "MCP server " + server + " · Tool " + (index ? labels[index] : '"send now"');
  for (const index of [0, 1, 2]) {
    await card.getByText(detail(index)).waitFor();
    assert.ok((await card.locator("p").innerText()).startsWith(detail(index) + "."));
    assert.deepEqual(JSON.parse(await card.locator("pre code").innerText()), args);
    assert.ok(!requests.some(request => request.method === "tools/call"));
    await card.getByRole("button", { name: index === 2 ? "Allow once" : "Deny", exact: true }).click();
  }
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(requests.filter(r => r.method === "tools/call").map(r => [r.params.name, r.params.arguments]),
    [["send  now", args]]);
  fixture.finish(" complete");
  await answer.getByText("Hello complete", { exact: true }).waitFor();
  const row = page.locator("article").last();
  await row.getByText(/^Worked for /).click();
  const group = row.getByText("Used " + server + " integration", { exact: true });
  await group.click();
  assert.equal(await group.getAttribute("aria-description"), server + " · 1 MCP call");
  for (const [index, label] of labels.entries()) {
    const text = (index === 2 ? "" : "Declined · ") + server + " · " + label;
    const summary = row.getByText(text, { exact: true });
    await summary.click();
    assert.equal(await summary.locator("..").locator("p").innerText(), detail(index));
  }
  await desktop.close(true);
});

test("an oversized MCP catalog restores the draft for a manual retry without MCP", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const names = Array.from({ length: 65 }, (_, i) => "greet_" + i);
  const requests = await mcpServer(t, profile, { names });
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const article = page.locator("article").last();
  const question = "Summarize the attached note";
  const text = "Private draft text";
  await prompt.fill(question);
  await page.locator("#source").setInputFiles({
    name: "note.txt", mimeType: "text/plain", buffer: Buffer.from(text),
  });
  const file = page.locator("#selected").getByText("note.txt", { exact: true });
  await file.waitFor();
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "demo", exact: true }).click();
  await page.locator("#mcp-selected").waitFor();
  await prompt.press("Enter");
  const limit = "This MCP catalog exceeds 64 tools or 64 KiB. Discovery may have contacted the server. No tool call or model request was sent. Send again without MCP.";
  await article.getByText(limit, { exact: true }).waitFor();
  assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list"]);
  assert.doesNotMatch(JSON.stringify(requests), /Private draft text|Summarize the attached note/);
  assert.equal(fixture.exchanges.length, 0);
  assert.ok(await page.locator("#mcp-selected").isHidden());
  assert.equal(await prompt.inputValue(), question);
  await file.waitFor();

  await prompt.press("Enter");
  await article.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  const { messages, tools } = fixture.exchanges[0];
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].content.split("\n\n").slice(1), [
    question, "Attached file: note.txt\nShell path for this turn: /note.txt\n" + text,
  ]);
  assert.ok(tools.every(tool => !tool.function.name.startsWith("mcp_")));
  fixture.finish(" recovered");
  await article.getByText("Hello recovered", { exact: true }).waitFor();
  assert.equal(requests.length, 2);
  await desktop.close(true);
});

test("oversized MCP arguments are blocked locally and a server rejection needs fresh approval", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const requests = await mcpServer(t, profile);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "demo", exact: true }).click();
  const mcpTool = "mcp_demo__greet";
  // The raw JSON fits. Escaping direction overrides for review exceeds 64 KiB.
  const oversized = { who: "private-oversize" + "\u202e".repeat(11000) };
  fixture.requestCommands({ mcpTool, args: oversized }, { mcpTool, args: {} });
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.fill("Greet Ada");
  await editor.press("Enter");
  const log = page.getByRole("log");
  const review = log.getByRole("region", { name: "MCP tool approval" });
  const allow = review.getByRole("button", { name: "Allow once" });
  await review.waitFor();
  const limit = "MCP arguments exceed the 64 KiB approval limit after JSON formatting. This call was not sent. Use smaller arguments.";
  await log.getByText("Tool request blocked", { exact: true }).click();
  await log.getByText(limit, { exact: true }).waitFor();
  assert.doesNotMatch(await log.textContent(), /private-oversize/);
  const offered = fixture.exchanges[0].tools.find(entry => entry.function.name === mcpTool);
  assert.deepEqual(offered.function.parameters.required, ["who"]);
  assert.deepEqual(JSON.parse(await review.locator("pre").textContent()), {});
  assert.deepEqual(requests.map(request => request.method), ["server/discover", "tools/list"]);

  const args = { who: "Ada" };
  fixture.requestCommands({ mcpTool, args });
  await allow.click();
  await review.locator("pre").getByText(/Ada/).waitFor();
  assert.deepEqual(JSON.parse(await review.locator("pre").textContent()), args);
  const calls = () => requests.filter(request => request.method === "tools/call")
    .map(request => [request.params.name, request.params.arguments]);
  assert.deepEqual(calls(), [["greet", {}]]);
  const failure = "The MCP server rejected the arguments. Check the tool parameters and the previous outcome before requesting a corrected call.";
  const [blocked, rejected] = fixture.exchanges[1].messages.slice(-2);
  assert.equal(blocked.role, "tool");
  assert.deepEqual(JSON.parse(blocked.content), { error: limit });
  assert.equal(rejected.role, "tool");
  assert.deepEqual(JSON.parse(rejected.content), { error: failure });

  await allow.click();
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges[2].messages;
  const replies = messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 3);
  assert.deepEqual(replies.slice(0, 2), [blocked, rejected]);
  assert.deepEqual(JSON.parse(replies[2].content), { untrusted_mcp_output: "Welcome Ada" });
  fixture.finish(" greeted");
  await log.getByText("Hello greeted", { exact: true }).waitFor();
  await log.getByText(/^Worked for /).waitFor();
  // The opened correction keeps the activity visible on completion.
  assert.ok(await log.getByText(limit, { exact: true }).isVisible());
  await log.getByText("demo · greet failed", { exact: true }).click();
  await log.getByText(failure, { exact: true }).waitFor();
  const sensitive = /private-server-message|private-parameter-details/;
  assert.doesNotMatch(JSON.stringify(messages), sensitive);
  assert.doesNotMatch(await log.textContent(), sensitive);
  assert.deepEqual(calls(), [["greet", {}], ["greet", args]]);
  assert.equal(fixture.exchanges.length, 3);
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
      const event = JSON.parse(frame);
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
  const review = page.getByRole("region", { name: "MCP tool approval" });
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
  assert.deepEqual(offered.filter(name => name.startsWith("mcp")), [tool]);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].tools), /Private server instructions|127\.0\.0\.1/);
  assert.match(await review.innerText(), /demo.*greet/s);
  const displayed = await review.locator("pre").innerText();
  assert.ok(displayed.includes('"wh\\u200bo": "Zoë\\u2060東京"'));
  assert.ok(displayed.includes('"who\\udb40\\udc61": "🦀\\udb40\\udc20"'));
  assert.deepEqual(JSON.parse(displayed), skip);
  await review.getByRole("button", { name: "Deny" }).click();
  await review.locator("pre").getByText(/Ada/).waitFor();
  assert.deepEqual(JSON.parse(await review.locator("pre").textContent()), args);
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
  assert.match(followUp, /declined.*untrusted_mcp_output.*Welcome Ada/is);
  assert.doesNotMatch(followUp, /Private server instructions|127\.0\.0\.1/);
  fixture.finish(" done");
  await page.locator(".answer").getByText("Hello done", { exact: true }).waitFor();
  await send("Next turn");
  await live();
  assert.ok(!fixture.exchanges[2].tools.some(entry => entry.function.name === tool));
  assert.equal(requests.length, 3);
  fixture.finish(" again");
  await page.locator(".answer").getByText("Hello again", { exact: true }).waitFor();

  // Reuse the live chat's catalog across an unselected turn and Stop.
  // Even an identical call still needs a separate decision each time.
  const repeat = async text => {
    await picker.click();
    await demo.click();
    fixture.requestCommands({ mcpTool: tool, args });
    await send(text);
    await review.locator("pre").getByText(/Ada/).waitFor();
    assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list", "tools/call"]);
  };
  await repeat("Try again");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await review.waitFor({ state: "hidden" });
  await page.locator("article").last().getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await page.getByText(/Outcome unknown/).count(), 0);
  await repeat("Continue");
  await review.getByRole("button", { name: "Allow once" }).click();
  await live();
  assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list", "tools/call", "tools/call"]);
  fixture.finish(" reused");
  await page.locator(".answer").getByText("Hello reused", { exact: true }).waitFor();
  await desktop.close(true);
});

test("one activity row names the configured integration and counts only completed work", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  // The service identifies itself as demo. The configured name is different.
  const name = "team_" + "w".repeat(48);
  const requests = await mcpServer(t, profile, { serverName: name });
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await page.setViewportSize({ width: 390, height: 758 });
  await page.locator("#source").setInputFiles({
    name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello"),
  });
  await page.locator("#selected").getByText("note.txt").waitFor();
  await page.getByRole("button", { name: "MCP servers", exact: true }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
  const greet = args => ({ mcpTool: "mcp_" + name + "__greet", args });
  fixture.requestCommands(greet({}), greet({ who: "Skip" }), "pwd", greet({ who: "Ada" }),
    { path: "/note.txt" }, "printf done", greet({ who: "Ada" }));
  await page.locator("#prompt").fill("Greet and check the file");
  await page.locator("#prompt").press("Enter");
  const log = page.getByRole("log");
  const decide = (name, decision = "Allow once") => log.getByRole("region", { name, exact: true })
    .getByRole("button", { name: decision, exact: true }).click();
  await decide("MCP tool approval"); // Missing argument is rejected by the server.
  await decide("MCP tool approval", "Deny");
  await decide("Command approval");
  await decide("MCP tool approval");
  const row = log.locator(".tool-group > summary");
  const used = "Used " + name + " integration";
  await log.getByText(used + ", ran a command", { exact: true }).waitFor();
  await row.press("Enter");
  await decide("File read approval");
  await decide("Command approval");
  await decide("MCP tool approval");
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done");
  await log.getByText("Hello done", { exact: true }).waitFor();

  // An opened disclosure stays open as successful calls join the same group.
  assert.equal(await row.count(), 1);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../mcp-mixed.png"), scale: "css" });
  }
  assert.equal(await row.textContent(), used + ", read a file, ran 2 commands");
  assert.equal(await row.getAttribute("aria-description"), name + " · 2 MCP calls");
  assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.parentElement.open));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const failed = log.getByText(name + " · greet failed", { exact: true });
  await failed.waitFor();
  assert.ok(await failed.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await log.getByText("Declined · " + name + " · greet", { exact: true }).waitFor();
  const calls = log.getByText(name + " · greet", { exact: true });
  assert.equal(await calls.count(), 2);
  await calls.last().press("Enter");
  await log.locator(".tool-group details[open] .output").getByText("Welcome Ada", { exact: true }).waitFor();
  assert.equal(await calls.first().evaluate(el => el.parentElement.open), false);
  assert.equal(requests.filter(r => r.method === "tools/call").length, 3);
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
      const event = JSON.parse(frame);
      socket.send(frame);
      if (event.kind === "toolStarted") started.resolve(event);
      if (event.kind === "ready" && event.resume) resumed.resolve(event.resume);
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
  const running = card.getByText("Calling MCP tool…", { exact: true });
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
    assert.match(await card.innerText(), /demo.*greet/s);
    assert.deepEqual(JSON.parse(await card.locator("pre").textContent()), args);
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
      const event = JSON.parse(frame);
      if (event.kind === "ready") resume = event.resume;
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
  fixture.requestCommands("echo finished", { mcpTool: "mcp_demo__greet", args });
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Run a check and greet Ada");
  await prompt.press("Enter");
  const card = page.locator(".approval");
  const allow = card.getByRole("button", { name: "Allow once" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await card.getByText("echo finished", { exact: true }).waitFor();
  await allow.click();
  await card.locator("pre").getByText(/Ada/).waitFor();
  await allow.click();
  await Promise.all([invoked, card.getByText("Calling MCP tool…", { exact: true }).waitFor()]);
  await stop.click();
  const id = await stopped.promise;
  release();
  await page.reload();

  const turn = page.locator("article").last();
  await turn.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(resume.id, id);
  assert.equal(resume.approval, null);
  const title = "Outcome unknown · demo · greet";
  const warning = "The server may have made changes. Check before retrying.";
  await turn.getByText(warning, { exact: true }).waitFor();
  await turn.getByText(title, { exact: true }).click();
  const details = turn.locator("pre").filter({ hasText: "Ada" });
  await details.waitFor();
  assert.deepEqual(JSON.parse(await details.textContent()), args);
  assert.deepEqual(await turn.locator(".output code").allTextContents(), ["finished\n"]);
  assert.doesNotMatch(await turn.textContent(), /Welcome Ada|Calling MCP tool/);
  assert.equal(await card.count(), 0);
  assert.equal(await turn.getByRole("button", { name: /Retry|Try again|Allow|Deny/ }).count(), 0);

  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Copy as Markdown", exact: true }).click();
  await page.getByText("Copied conversation as Markdown", { exact: true }).waitFor();
  const markdown = await page.evaluate(() => window.copied);
  for (const text of [title, warning]) assert.equal(markdown.split(text).length, 2);
  assert.doesNotMatch(markdown, /"who"|Welcome Ada/);
  assert.deepEqual(decisions, [1, 2]);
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
