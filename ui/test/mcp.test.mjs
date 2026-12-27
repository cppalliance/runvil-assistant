import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseModel, session } from "./desktop.mjs";

async function mcpServer(t, profile) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const message = JSON.parse(Buffer.concat(chunks));
    requests.push(message);
    const result = {
      "server/discover": {
        resultType: "complete", supportedVersions: ["2026-07-28"],
        capabilities: { tools: {} }, ttlMs: 0, cacheScope: "private",
        _meta: { "io.modelcontextprotocol/serverInfo": { name: "demo", version: "1" } },
        instructions: "Private server instructions",
      },
      "tools/list": { tools: [{
        name: "greet", description: "Greet a name", inputSchema: {
          type: "object", properties: { who: { type: "string" } }, required: ["who"],
        },
      }] },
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
  execFileSync(seed, [join(profile, "vault"), String(server.address().port)], { windowsHide: true });
  return requests;
}

test("only the selected MCP server connects and every call needs its own approval", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const requests = await mcpServer(t, profile);
  const desktop = await launch();
  const { page } = desktop;
  const editor = page.locator("#prompt");
  const picker = page.getByRole("button", { name: "MCP servers", exact: true });
  const demo = page.getByRole("menuitemradio", { name: "demo" });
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
  assert.equal(await page.getByRole("menuitemradio").count(), 1);
  assert.equal(requests.length, 0);
  await page.keyboard.press("Escape");
  await demo.waitFor({ state: "hidden" });
  assert.ok(await picker.evaluate(button => document.activeElement === button));
  await picker.press("Enter");
  await demo.waitFor();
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
  const args = { who: "Ada" };
  fixture.requestCommands({ mcpTool: tool, args: { who: "Skip" } }, { mcpTool: tool, args });
  await editor.press("Enter");
  await review.waitFor();
  assert.ok(await chip.isHidden());
  assert.deepEqual(requests.map(r => r.method), ["server/discover", "tools/list"]);
  const offered = fixture.exchanges[0].tools.map(tool => tool.function.name);
  assert.deepEqual(offered.filter(name => name.startsWith("mcp")), [tool]);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].tools), /Private server instructions|127\.0\.0\.1/);
  assert.match(await review.innerText(), /demo.*greet/s);
  assert.deepEqual(JSON.parse(await review.locator("pre").textContent()), { who: "Skip" });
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
  await desktop.close(true);
});

test("opening the MCP picker without a configuration leaves the draft alone", {
  skip: process.platform !== "win32", timeout: 30000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const prompt = page.locator("#prompt");
  const trigger = page.locator("#mcp");
  await prompt.fill("Still local");
  await trigger.click();
  await page.getByText("No MCP servers configured").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#mcp-menu").waitFor({ state: "hidden" });
  assert.ok(await trigger.evaluate(node => document.activeElement === node));
  assert.equal(await prompt.inputValue(), "Still local");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
