// Drive a fresh, isolated WebView2 profile belonging to this test process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, rmdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, toNamespacedPath } from "node:path";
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
async function provider(t) {
  const exchanges = [];
  const listings = [];
  let commands = [];
  let progress;
  let pauseNext = false;
  let failNext = false;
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
      failNext = false;
      res.writeHead(400).end("sensitive test error: should never appear");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    if (commands.length) {
      const tool_calls = commands.map((command, index) => ({
        index, id: "call" + index, type: "function",
        function: typeof command === "string"
          ? { name: "Shell", arguments: JSON.stringify({ command }) }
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
    requestCommands(...scripts) { commands = scripts; },
    announce(message, ...scripts) { progress = message; commands = scripts; },
    pause() { pauseNext = true; },
    fail() { failNext = true; },
    preview(content) {
      const chunk = { choices: [{ index: 0, delta: { content }, finish_reason: null }] };
      exchanges.at(-1).res.write("data: " + JSON.stringify(chunk) + "\n\n");
    },
    finish(content = " <world>", tokens, reason = "stop") {
      const end = { choices: [{ index: 0, delta: { content }, finish_reason: reason }] };
      if (tokens) end.usage = { prompt_tokens: tokens - 50, completion_tokens: 50, total_tokens: tokens };
      exchanges.at(-1).res.end("data: " + JSON.stringify(end) + "\n\ndata: [DONE]\n\n");
    },
  };
}

async function checkMenus(page, prompt) {
  const bar = page.getByRole("group", { name: "Application menus" });
  const menu = page.getByRole("menu");
  await bar.getByRole("button", { name: "File" }).click();
  await menu.getByRole("menuitem", { name: "New chat" }).waitFor();
  await page.keyboard.press("ArrowRight");
  await menu.getByRole("menuitem", { name: "Select All" }).click();
  const original = await prompt.inputValue();
  assert.equal(await prompt.evaluate(node => node.selectionEnd - node.selectionStart), original.length);
  await bar.getByRole("button", { name: "Edit" }).click();
  await menu.getByRole("menuitem", { name: "Delete", exact: true }).click();
  assert.equal(await prompt.inputValue(), "");
  await bar.getByRole("button", { name: "Edit" }).click();
  await menu.getByRole("menuitem", { name: "Undo" }).click();
  assert.equal(await prompt.inputValue(), original);
  const view = bar.getByRole("button", { name: "View" });
  await view.click();
  await menu.getByRole("menuitem", { name: "Light theme" }).click();
  const paper = () => page.locator("main").evaluate(node => getComputedStyle(node).backgroundColor);
  assert.equal(await paper(), "rgb(255, 255, 255)");
  await page.keyboard.press("Alt+v");
  await menu.getByRole("menuitem", { name: "Dark theme" }).click();
  assert.equal(await paper(), "rgb(24, 24, 24)");
  await bar.getByRole("button", { name: "Help" }).click();
  await menu.getByRole("menuitem", { name: "Keyboard Shortcuts" }).click();
  const help = page.getByRole("dialog", { name: "Keyboard Shortcuts" });
  await help.getByText("Ctrl+Alt+A", { exact: true }).waitFor();
  await help.getByRole("button", { name: "Done" }).click();
  await page.keyboard.press("Control+/");
  await help.waitFor();
  await page.keyboard.press("Escape");
  await help.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), original);
}

async function checkCatalog(page, fixture) {
  const provider = page.getByRole("combobox", { name: "Model provider" });
  const load = page.getByRole("button", { name: "Load models" });
  const model = page.getByRole("textbox", { name: "Runvil model" });
  await provider.selectOption("openrouter");
  assert.equal(fixture.listings.length, 0);
  await model.fill("Keep the manual choice");
  await load.click();
  await page.getByText(/Models unavailable/).waitFor();
  assert.equal(await model.inputValue(), "Keep the manual choice");
  assert.doesNotMatch(await page.locator("body").textContent(), /private catalog error|sk-or-test/);
  await load.click();
  await page.getByText("Loading models…").waitFor();
  for (let i = 0; i < 100 && fixture.listings.length < 2; i++) await delay(30);
  const stalled = fixture.listings[1];
  assert.ok(stalled);
  await page.keyboard.press("Escape");
  await provider.waitFor({ state: "hidden" });
  await page.getByTitle("Select model").click();
  await provider.selectOption("openrouter");
  await load.click();
  const search = page.getByRole("combobox", { name: "Search models" });
  await search.waitFor();
  stalled.end(JSON.stringify({ data: [{ id: "obsolete" }] }));
  await search.fill("missing model");
  await page.getByText("No models found").waitFor();
  await search.press("Enter");
  assert.ok(await search.isVisible());
  await search.fill("VENDOR/");
  assert.equal(await page.getByRole("option").filter({ hasText: "openrouter/vendor/" }).count(), 2);
  await search.press("ArrowDown");
  const results = page.getByRole("listbox", { name: "Provider models" });
  assert.equal(await results.getByRole("option", { selected: true }).textContent(), "openrouter/vendor/swift");
  await search.press("ArrowUp");
  const limit = await page.evaluate(() => (32000).toLocaleString() + " token context");
  await results.getByRole("option", { selected: true }).getByText(limit).waitFor();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../models.png"), scale: "css" });
  }
  await search.press("Enter");
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/fixture");
  const levels = page.getByRole("combobox", { name: "Reasoning effort" });
  await levels.waitFor({ timeout: 6000 });
  assert.deepEqual(await levels.locator("option").allTextContents(), ["Default", "Low", "High"]);
  // Loading the same deployment again must discard capabilities it no longer advertises.
  await page.getByTitle("Select model").click();
  await load.click();
  await search.waitFor();
  await search.press("Escape");
  await provider.waitFor({ state: "hidden" });
  await levels.waitFor({ state: "hidden" });
  assert.equal(fixture.exchanges.length, 0);
}

async function checkFind(page, prompt) {
  await prompt.fill("Preserve my question");
  await prompt.press("Control+f");
  const search = page.getByRole("textbox", { name: "Find in chat" });
  const count = page.locator("#find output");
  const active = () => page.evaluate(() => Array.from(CSS.highlights.get("chat-current") ?? [], range => range.toString()));
  await search.fill("Preserve my question");
  assert.equal(await count.textContent(), "0 results");
  assert.ok(await page.getByRole("button", { name: "Next result" }).isDisabled());
  await search.fill("AGAIN. Try this Rust");
  assert.equal(await count.textContent(), "1 / 1 results");
  assert.deepEqual(await active(), ["again. Try this Rust"]);
  // Use an earlier turn with enough content below to scroll it to the top.
  await search.fill("cancel this");
  const matchOffset = () => page.evaluate(() => {
    const [range] = CSS.highlights.get("chat-current");
    return range.getBoundingClientRect().top - document.getElementById("transcript").getBoundingClientRect().top;
  });
  await page.locator("#transcript").evaluate((node, offset) => { node.scrollTop += offset - 14; }, await matchOffset());
  assert.ok(Math.abs(await matchOffset() - 14) <= 1);
  await search.press("Enter");
  assert.ok(await matchOffset() >= 28);
  await search.fill("println!(");
  assert.deepEqual(await active(), ["println!("]);
  await search.fill("long-line");
  assert.equal(await count.textContent(), "1 / 24 results");
  await search.press("Shift+Enter");
  assert.equal(await count.textContent(), "24 / 24 results");
  assert.ok(await page.locator(".snippet pre").last().evaluate(node => node.scrollLeft > 0));
  await search.press("Enter");
  assert.equal(await count.textContent(), "1 / 24 results");
  assert.equal(await page.locator(".snippet pre").last().evaluate(node => node.scrollLeft), 0);
  await page.getByRole("button", { name: "Next result" }).click();
  assert.equal(await count.textContent(), "2 / 24 results");
  await page.getByRole("button", { name: "Previous result" }).click();
  assert.equal(await count.textContent(), "1 / 24 results");
  await search.fill("again. Try this Rust");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../find.png"), scale: "css" });
  }
  await search.press("Escape");
  assert.deepEqual(await active(), []);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "prompt");
  assert.equal(await prompt.inputValue(), "Preserve my question");
  await page.keyboard.press("Alt+e");
  await page.getByRole("menuitem", { name: "Find", exact: true }).click();
  assert.equal(await search.inputValue(), "again. Try this Rust");
  await page.getByRole("button", { name: "Close find" }).click();
  await prompt.fill("");
}

async function checkQuoting(page, prompt, fixture) {
  const before = fixture.exchanges.length;
  const reply = page.locator(".answer").last();
  const add = page.getByRole("button", { name: "Add to chat" });
  const chip = page.locator("#quotes");
  const strong = reply.locator("strong");
  await prompt.fill("Write a long answer");
  await strong.scrollIntoViewIfNeeded();
  await strong.selectText();
  await add.waitFor();
  await page.keyboard.press("Escape");
  await add.waitFor({ state: "hidden" });
  assert.ok(await chip.isHidden());
  await strong.selectText();
  await add.click();
  await chip.getByText("1 selection").click();
  await chip.getByText("“again”").waitFor();
  await page.keyboard.press("Escape");
  await chip.getByRole("button", { name: "Remove selected text attachment" }).click();
  assert.ok(await chip.isHidden());
  assert.equal(await prompt.inputValue(), "Write a long answer");
  await reply.locator("p").first().selectText();
  await add.click();
  await reply.locator("th").first().scrollIntoViewIfNeeded();
  await reply.locator("th").first().selectText();
  await add.click();
  await chip.getByText("2 selections").waitFor();
  await page.keyboard.press("Control+Alt+ArrowRight");
  assert.ok(await chip.isHidden());
  await page.keyboard.press("Control+Alt+ArrowLeft");
  await chip.getByText("2 selections").click();
  await chip.getByText("“Hello again. Try this Rust example.”").waitFor();
  await chip.getByText("“Action”").waitFor();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../quotes.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  assert.equal(await prompt.inputValue(), "Write a long answer");
  assert.equal(fixture.exchanges.length, before);
  fixture.fail();
  await prompt.press("Enter");
  await page.locator("article").last().getByText(/model request failed/i).waitFor();
  await chip.getByText("2 selections").waitFor();
  assert.equal(await prompt.inputValue(), "Write a long answer");
  assert.equal(fixture.exchanges.length, before + 1);
}

async function checkScrolling(page, prompt, fixture) {
  const transcript = page.getByRole("log");
  const latest = page.getByRole("button", { name: "Scroll to bottom" });
  const bottom = () => page.waitForFunction(() => {
    const node = document.getElementById("transcript");
    return node.scrollHeight - node.clientHeight - node.scrollTop <= 1;
  });
  await checkQuoting(page, prompt, fixture);
  await prompt.press("Enter");
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.ok(await page.locator("#quotes").isHidden());
  await page.locator(".question").last().getByText("2 selections").waitFor();
  const sent = JSON.stringify(fixture.exchanges.at(-1).messages.at(-1));
  assert.match(sent, /Write a long answer.*Selected text:.*Hello again\. Try this Rust example\..*Selected text:.*Action/);
  assert.doesNotMatch(sent, /println|Shell path|Attached file/);
  await bottom();
  assert.equal(await latest.count(), 0);
  const position = await transcript.evaluate(node => {
    node.scrollTop = 42;
    return node.scrollTop;
  });
  assert.ok(position > 0);
  await latest.waitFor();
  const mask = () => transcript.evaluate(node => getComputedStyle(node).maskImage);
  assert.match(await mask(), /linear-gradient/);
  await page.emulateMedia({ forcedColors: "active" });
  assert.equal(await mask(), "none");
  await page.emulateMedia({ forcedColors: null });
  fixture.preview("\n\nStill streaming");
  await answer.getByText(/Still streaming/).waitFor();
  assert.equal(await transcript.evaluate(node => node.scrollTop), position);
  await prompt.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in chat" });
  await find.fill("More lines");
  assert.equal(await page.locator("#find output").textContent(), "0 results");
  fixture.preview("\n\nMore lines".repeat(40));
  await answer.getByText(/More lines/).waitFor();
  await page.getByText("1 / 40 results").waitFor();
  assert.ok(await transcript.evaluate(node => node.scrollTop) > position);
  await transcript.evaluate((node, y) => { node.scrollTop = y; }, position);
  await page.keyboard.press("Control+Alt+ArrowRight");
  assert.ok(await find.isHidden());
  assert.equal(await page.evaluate(() => CSS.highlights.has("chat-match")), false);
  assert.equal(await prompt.inputValue(), "First draft\nline two");
  assert.equal(await latest.count(), 0);
  await page.keyboard.press("Control+Alt+ArrowLeft");
  await latest.waitFor();
  assert.equal(await transcript.evaluate(node => node.scrollTop), position);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../scroll.png"), scale: "css" });
  }
  await latest.click();
  await bottom();
  await latest.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.id), "prompt");
  fixture.finish("\n\nThe end");
  await answer.getByText("The end", { exact: true }).waitFor();
  await bottom();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await transcript.evaluate(node => { node.scrollTop = 0; });
  await page.waitForFunction(() => getComputedStyle(document.getElementById("transcript")).maskImage === "none");
  await latest.press("Enter");
  await bottom();
  await page.emulateMedia({ reducedMotion: null });
}

async function checkShell(page, prompt, fixture) {
  const meter = page.getByRole("img", { name: /Context usage/ });
  const effort = page.getByRole("combobox", { name: "Reasoning effort" });
  assert.equal(await meter.count(), 0);
  assert.equal(await effort.count(), 0);
  await page.getByTitle("Select model").click();
  const input = page.getByRole("textbox", { name: "Runvil model" });
  await input.fill("openrouter/openai/gpt-5.4-mini");
  await input.press("Enter");
  await effort.waitFor();
  assert.equal(await effort.inputValue(), "");
  assert.deepEqual(await effort.locator("option").allTextContents(), ["Default", "Low", "Medium", "High", "Extra high"]);
  await effort.selectOption({ label: "High" });
  assert.equal(await meter.count(), 0);
  const question = "Calculate using a shell";
  const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  const source = page.locator("#source");
  const selected = page.locator("#selected");
  const files = [file("report.txt", "42 is from the snapshot\n"), file("tail.txt", "Another line")];
  fixture.requestCommands("cat /report.txt /tail.txt", "printf denied");
  await source.setInputFiles([...files, file("omit.txt", "removed text")]);
  await selected.getByText("omit.txt", { exact: true }).waitFor();
  await selected.locator(".file").filter({ hasText: "omit.txt" }).getByRole("button").click();
  assert.equal(await selected.locator(".file").count(), 2);
  await source.setInputFiles([file("ignore.txt", "bad batch"), file("REPORT.TXT", "duplicate")]);
  await selected.getByText("Choose files with different names.").waitFor();
  await selected.getByRole("button", { name: "Dismiss" }).click();
  assert.equal(await selected.locator(".file").count(), 2);
  await source.setInputFiles(file("too-big", "x".repeat(65534)));
  await selected.getByText("Choose files totaling 64 KB or less.").waitFor();
  await selected.getByRole("button", { name: "Dismiss" }).click();
  await prompt.fill(question);
  await prompt.press("Enter");
  const approval = page.locator(".approval");
  await approval.getByText("cat /report.txt /tail.txt").waitFor();
  await approval.getByText(/File copy \/report\.txt/).waitFor();
  await approval.getByText(/File copy \/tail\.txt/).waitFor();
  const sentFiles = JSON.stringify(fixture.exchanges.at(-1).messages.at(-1));
  assert.match(sentFiles, /Attached file: report\.txt.*Attached file: tail\.txt.*Another line/);
  assert.doesNotMatch(sentFiles, /removed text|bad batch|duplicate/);
  await page.getByRole("button", { name: "New chat" }).click();
  await prompt.fill("Keep this draft");
  await page.getByText("Command approval · Ctrl+Alt+A").waitFor();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  const waiting = page.getByTitle("Command approval (Ctrl+Alt+A)");
  assert.equal(await waiting.textContent(), "Hello there");
  await page.keyboard.press("Control+Alt+a");
  await page.waitForFunction(() => document.activeElement?.classList.contains("approval"));
  assert.equal(await prompt.inputValue(), "");
  const first = fixture.exchanges.length;
  assert.equal(await effort.inputValue(), "high");
  assert.ok(await effort.isDisabled());
  assert.equal(fixture.exchanges.at(-1).reasoning.effort, "high");
  assert.equal(fixture.exchanges.at(-1).tools[0].function.name, "Shell");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../approval.png"), scale: "css" });
  }
  await approval.getByRole("button", { name: "Allow once" }).click();
  await approval.getByText("printf denied").waitFor();
  assert.equal(fixture.exchanges.length, first);
  await approval.getByRole("button", { name: "Deny" }).click();
  assert.equal(await waiting.count(), 0);
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, first + 1);
  assert.equal(fixture.exchanges.at(-1).reasoning.effort, "high");
  const replies = fixture.exchanges.at(-1).messages.filter(m => m.role === "tool");
  assert.equal(replies.length, 2);
  assert.match(JSON.stringify(replies[0]), /Exit code: 0/);
  assert.match(JSON.stringify(replies[0]), /42 is from the snapshot/);
  assert.match(JSON.stringify(replies[1]), /declined/);
  fixture.finish(" again", 100000);
  await page.getByRole("img", { name: "Context usage: 25%" }).waitFor();
  await meter.hover();
  const tooltip = page.getByRole("tooltip");
  await tooltip.getByText("25% used (75% left)").waitFor();
  await tooltip.getByText("100k / 400k tokens used").waitFor();
  assert.ok(await tooltip.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return bounds.left >= 8 && bounds.right <= window.innerWidth - 8;
  }));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../context.png"), scale: "css" });
  }
  await meter.press("Escape");
  await tooltip.waitFor({ state: "hidden" });
  await page.getByTitle("Select model").click();
  await page.getByRole("button", { name: /vendor\/fixture.*Recent/i }).click();
  assert.equal(await meter.count(), 0);
  assert.equal(await effort.count(), 0);
  await page.getByTitle("Select model").click();
  await page.getByRole("button", { name: /gpt-5.4-mini.*Recent/i }).click();
  await effort.waitFor();
  assert.equal(await effort.inputValue(), "");
  await meter.waitFor();
  const row = page.locator("article").last();
  await row.getByText(/Worked for/).click();
  await row.getByText("Ran a command", { exact: true }).press("Enter");
  await row.getByText("Shell · cat /report.txt /tail.txt", { exact: true }).click();
  await row.locator("pre").filter({ hasText: "42" }).last().waitFor();
  assert.match(await row.locator("pre").last().textContent(), /declined/);
  const output = row.locator("pre").nth(1);
  assert.equal(await output.textContent(), "42 is from the snapshot\nAnother line\n");
  await row.getByText("Exit code 0", { exact: true }).waitFor();
  const command = row.getByRole("button", { name: "Copy command" });
  const copy = row.getByRole("button", { name: "Copy output" });
  await command.click();
  await row.getByText("Copy failed", { exact: true }).waitFor();
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copiedValue = text; };
  });
  await row.getByRole("button", { name: "Copy failed" }).press("Enter");
  await row.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedValue), "cat /report.txt /tail.txt");
  await copy.click();
  await page.waitForFunction(() => window.copiedValue === "42 is from the snapshot\nAnother line\n");
  await page.waitForFunction(node => node.getBoundingClientRect().bottom <=
    node.closest(".transcript").getBoundingClientRect().bottom, await output.elementHandle());
  await page.waitForFunction(node => {
    const arrow = document.getElementById("latest");
    return arrow.getAttribute("aria-hidden") === "true"
      || node.getBoundingClientRect().bottom <= arrow.getBoundingClientRect().top;
  }, await row.locator(".shell-result").first().elementHandle());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../activity.png"), scale: "css" });
  }
  await row.getByText(/Worked for/).click();
  assert.ok(await row.getByText("Ran a command", { exact: true }).isHidden());
  fixture.requestCommands("printf pear > /note", "cat /note; cat /report.txt",
    { path: "/note", offset: 1, limit: 1 }, { path: "/tail.txt" });
  await prompt.fill("Use a scratch file");
  await prompt.press("Enter");
  await approval.getByText("printf pear > /note").waitFor();
  await approval.getByRole("button", { name: "Allow once" }).click();
  await approval.getByText("cat /note; cat /report.txt").waitFor();
  assert.doesNotMatch(await approval.textContent(), /File copy/);
  await approval.getByRole("button", { name: "Allow once" }).click();
  await approval.getByText("Allow Runvil to read this file?").waitFor();
  await approval.getByText("/note", { exact: true }).waitFor();
  await approval.getByText(/Offset 1 · Limit 1/).waitFor();
  await approval.getByRole("button", { name: "Allow once" }).click();
  await approval.getByText("/tail.txt", { exact: true }).waitFor();
  await approval.getByRole("button", { name: "Deny" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const followup = fixture.exchanges.at(-1);
  assert.deepEqual(followup.tools.map(t => t.function.name), ["Shell", "Read"]);
  const result = followup.messages.at(-3);
  assert.match(JSON.stringify(followup.messages.at(-2)), /pear/);
  assert.match(JSON.stringify(followup.messages.at(-1)), /declined this file read/);
  assert.doesNotMatch(JSON.stringify(followup.messages.at(-1)), /Another line/);
  assert.equal(fixture.exchanges.at(-1).reasoning?.effort, undefined);
  assert.equal(result.role, "tool");
  assert.match(JSON.stringify(result), /pear/);
  assert.doesNotMatch(JSON.stringify(result), /42 is from the snapshot/);
  fixture.finish(" again", 256000);
  await page.getByRole("img", { name: "Context usage: 64%" }).waitFor();
  await meter.focus();
  await tooltip.getByText("64% full").waitFor();
  await row.getByText(/Worked for/).click();
  await row.getByText("Ran 2 commands, read a file", { exact: true }).click();
  assert.equal(await row.locator("details details details").count(), 3);
  await row.getByText("Shell · printf pear > /note", { exact: true }).click();
  await row.getByText("No output", { exact: true }).waitFor();
  assert.equal(await row.getByRole("button", { name: "Copy output" }).count(), 0);
  await row.getByText("Shell · cat /note; cat /report.txt", { exact: true }).click();
  await row.getByText(/^Exit code [1-9]/).waitFor();
  await row.getByText("Read · /note", { exact: true }).press("Enter");
  await row.getByText("Offset 1 · Limit 1", { exact: true }).waitFor();
  await row.locator(".output code").filter({ hasText: /^pear\s*$/ }).waitFor();
  await row.getByText("Declined · /tail.txt", { exact: true }).click();
  await row.getByText("The user declined this file read.").waitFor();
  fixture.requestCommands("printf complete", "printf canceled");
  await source.setInputFiles(files);
  await selected.getByText("tail.txt", { exact: true }).waitFor();
  await prompt.fill("Stop before execution");
  await prompt.press("Enter");
  await approval.getByText("printf complete").waitFor();
  await approval.getByRole("button", { name: "Allow once" }).click();
  await approval.getByText("printf canceled").waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  const stopped = page.locator("article").last();
  await stopped.getByText("Stopped", { exact: true }).click();
  await stopped.getByText("Ran a command", { exact: true }).press("Enter");
  await stopped.getByText("Shell · printf complete", { exact: true }).click();
  await stopped.locator(".output").getByText("complete", { exact: true }).waitFor();
  assert.doesNotMatch(await stopped.textContent(), /printf canceled/);
  assert.equal(await prompt.inputValue(), "Stop before execution");
  assert.equal(await selected.locator(".file").count(), 2);
  assert.equal(await approval.count(), 0);
  assert.equal(await waiting.count(), 0);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await page.getByRole("button", { name: "Keep this draft" }).click();
  assert.equal(await meter.count(), 0);
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.equal(fixture.exchanges.length, first + 4);
}

// Synthetic events leave the system clipboard alone. A true return means
// the composer allowed the browser's ordinary insertion to proceed.
function pasteText(prompt, text) {
  return prompt.evaluate((node, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    return node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, text);
}

async function checkPastedText(page, prompt, selected) {
  const original = await prompt.inputValue();
  await prompt.fill("Before selection after");
  await prompt.evaluate(node => node.setSelectionRange(7, 16));
  const text = "  Header\n\n  Body\t".padEnd(5000, "x");
  assert.ok(await pasteText(prompt, text.slice(1)));
  assert.ok(await selected.isHidden());
  assert.equal(await pasteText(prompt, text), false);
  assert.equal(await prompt.inputValue(), "Before selection after");
  assert.equal(await selected.locator(".paste > span > span").textContent(), "Header Body ".padEnd(79, "x") + "…");
  assert.ok(await pasteText(prompt, "é".repeat(31_000)));
  assert.equal(await pasteText(prompt, text), false);
  const remove = selected.getByRole("button", { name: "Remove pasted text attachment" });
  assert.equal(await remove.count(), 2);
  assert.equal(await remove.last().getAttribute("aria-description"), "Pasted text (2).txt");
  await remove.last().click();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../paste.png"), scale: "css" });
  }
  await selected.getByRole("button", { name: "Show in text field" }).press("Enter");
  assert.ok(await selected.isHidden());
  assert.equal(await prompt.inputValue(), "Before " + text + " after");
  assert.ok(await prompt.evaluate(node => node === document.activeElement && node.selectionStart === 5007));
  await prompt.fill(original);
}

async function checkTransfers(page, profile) {
  const prompt = page.getByRole("textbox", { name: "Message" });
  const original = await prompt.inputValue();
  const selected = page.locator("#selected");
  await checkPastedText(page, prompt, selected);
  assert.ok(await pasteText(prompt, "Ordinary clipboard text"));
  await prompt.evaluate(node => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(["pasted"], "pasted.txt", { type: "text/plain" }));
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  });
  await selected.getByText("pasted.txt", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), original);
  await selected.getByRole("button", { name: "Remove attachment" }).click();
  const file = join(profile, "example.rs");
  await writeFile(file, "fn café() {}");
  const client = await page.context().newCDPSession(page);
  const bounds = await prompt.boundingBox();
  const drag = type => client.send("Input.dispatchDragEvent", {
    type, x: bounds.x + 8, y: bounds.y + 8,
    data: { items: [], files: [file], dragOperationsMask: 1 },
  });
  const target = page.getByText("Drop files to attach", { exact: true });
  try {
    await drag("dragEnter");
    await drag("dragOver");
    await target.waitFor();
    if (process.env.ASSISTANT_SCREENSHOT) {
      await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../drop.png"), scale: "css" });
    }
    await drag("dragCancel");
    await target.waitFor({ state: "hidden" });
    assert.ok(await selected.isHidden());
    await drag("dragEnter");
    await drag("dragOver");
    await drag("drop");
    await target.waitFor({ state: "hidden" });
  } finally {
    await client.detach();
  }
  assert.equal(await prompt.inputValue(), original);
}

async function checkImages(page) {
  const source = page.locator("#source");
  const selected = page.locator("#selected");
  const prompt = page.getByRole("textbox", { name: "Message" });
  await source.setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a jpeg") });
  await selected.getByText("Choose a readable PNG or JPEG image.").waitFor();
  await selected.getByRole("button", { name: "Dismiss" }).click();
  async function paste(type) {
    return prompt.evaluate(async (node, type) => {
      const canvas = document.createElement("canvas");
      canvas.width = 180;
      canvas.height = 120;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#267a78";
      ctx.fillRect(0, 0, 180, 120);
      ctx.fillStyle = "white";
      ctx.font = "20px sans-serif";
      ctx.fillText("Example", 50, 65);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type));
      const clipboardData = new DataTransfer();
      const file = new File([blob], type === "image/png" ? "paste.png" : "photo.jpg", { type });
      clipboardData.items.add(file);
      node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
      const reader = new FileReader();
      const loaded = new Promise(resolve => { reader.onload = () => resolve(reader.result); });
      reader.readAsDataURL(blob);
      return loaded;
    }, type);
  }
  const jpeg = await paste("image/jpeg");
  await selected.getByRole("button", { name: "Remove photo.jpg" }).waitFor();
  const data = await paste("image/png");
  const image = selected.getByRole("img", { name: "paste.png" });
  await image.waitFor();
  assert.equal(await image.getAttribute("src"), data);
  assert.equal(await image.evaluate(node => node.naturalWidth), 180);
  const gallery = page.getByRole("dialog", { name: "Image preview" });
  const trigger = selected.getByRole("button", { name: "paste.png", exact: true });
  const previous = gallery.getByRole("button", { name: "Previous image" });
  const next = gallery.getByRole("button", { name: "Next image" });
  await trigger.press("Enter");
  await gallery.getByRole("img", { name: "paste.png" }).waitFor();
  assert.ok(await next.isHidden());
  await previous.click();
  assert.ok(await gallery.locator("img").getAttribute("src") === jpeg, "Previous displays the JPEG");
  assert.ok(await previous.isHidden());
  await page.keyboard.press("ArrowRight");
  assert.ok(await gallery.locator("img").getAttribute("src") === data, "ArrowRight displays the PNG");
  await page.keyboard.press("ArrowLeft");
  await next.click();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../preview.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  await gallery.waitFor({ state: "hidden" });
  assert.ok(await trigger.evaluate(node => node === document.activeElement));
  await selected.getByRole("button", { name: "Remove photo.jpg" }).click();
  await source.setInputFiles({ name: "large.png", mimeType: "image/png", buffer: Buffer.alloc(4 * 1024 * 1024) });
  await selected.getByText("Choose images totaling 4 MB or less.").waitFor();
  await selected.getByRole("button", { name: "Dismiss" }).click();
  assert.ok(await image.isVisible());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../image.png"), scale: "css" });
  }
  return data;
}

async function checkAttachment(page, fixture, profile) {
  async function attach(buffer) {
    const opened = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach file" }).click();
    const picker = await opened;
    await picker.setFiles({ name: "example.rs", mimeType: "text/plain", buffer });
  }
  const send = page.getByRole("button", { name: "Send", exact: true });
  await attach(Buffer.from([0xff, 0x00]));
  await page.getByText("Choose a readable UTF-8 text file.").waitFor();
  assert.ok(await send.isDisabled());
  await attach(Buffer.alloc(65537));
  await page.getByText("Choose a file of 64 KB or less.").waitFor();
  await page.getByRole("button", { name: "Dismiss" }).click();
  const selected = page.locator("#selected");
  await attach(Buffer.from("wrong file"));
  await selected.getByText("example.rs", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Remove attachment" }).click();
  assert.ok(await selected.isHidden());
  await checkTransfers(page, profile);
  await selected.getByText("example.rs", { exact: true }).waitFor();
  await page.getByRole("button", { name: "First draft" }).click();
  assert.ok(await selected.isHidden());
  await page.getByRole("button", { name: "Hello there" }).click();
  assert.equal(await selected.textContent(), "example.rs");
  assert.equal(fixture.exchanges.length, 3);
}

async function checkFormattedReply(page, prompt, fixture) {
  // Use an isolated clipboard double so the test never changes the user's clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.copiedValue = text; } },
      configurable: true,
    });
  });
  const multiline = page.locator(".user-message").filter({ hasText: "next question" });
  await multiline.hover();
  const action = multiline.getByRole("button", { name: "Copy message" });
  await action.click();
  await multiline.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedValue), "next question\n2");
  const previous = page.locator(".user-message").last();
  await previous.getByRole("button", { name: "Copy message" }).press("Enter");
  await previous.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedValue), "Already writing");
  assert.equal(await prompt.inputValue(), "Already writing");
  await prompt.fill("Can you show an example?");
  await prompt.press("Enter");
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  const code = 'fn main() {\n    println!("Hello, world!");\n}\n// ' + "long-line".repeat(24);
  const markdown = [
    " **again**. Try this `Rust` example.",
    "",
    "```rust",
    code,
    "```",
    "",
    "| Action | Shortcut |",
    "| --- | --- |",
    "| Send | Enter |",
    "",
    "<script>throw Error('untrusted')</script>",
    "",
    "![image](https://invalid.example/never) [link](javascript:void) <img src=/never>",
  ].join("\n");
  fixture.finish(markdown);
  const controls = page.locator(".answer-actions").last();
  await answer.hover();
  await controls.getByRole("button", { name: "Copy", exact: true }).click();
  await controls.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedValue), "Hello" + markdown);
  await answer.getByRole("button", { name: "Copy code" }).waitFor();
  assert.equal(await answer.locator("pre code").textContent(), code);
  assert.equal(await answer.locator("strong").textContent(), "again");
  await checkFind(page, prompt);
  assert.equal(await answer.locator("th").count(), 2);
  assert.equal(await answer.locator("script, img, a, iframe").count(), 0);
  await answer.getByRole("button", { name: "Copy code" }).click();
  await answer.getByRole("button", { name: "Copied", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedValue), code);
  const pre = answer.locator("pre");
  assert.ok(await pre.evaluate(node => node.scrollWidth > node.clientWidth));
  await answer.getByRole("button", { name: "Enable word wrap" }).click();
  assert.ok(await pre.evaluate(node => node.scrollWidth <= node.clientWidth));
  await answer.getByRole("button", { name: "Disable word wrap" }).click();
  assert.ok(await pre.evaluate(node => node.scrollWidth > node.clientWidth));
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw Error("clipboard unavailable"); };
  });
  await answer.getByRole("button", { name: "Copy code" }).click();
  await answer.getByText("Copy failed", { exact: true }).waitFor();
  await controls.getByRole("button", { name: "Copy", exact: true }).press("Enter");
  await controls.getByText("Copy failed", { exact: true }).waitFor();
  const question = page.locator(".user-message").last();
  await question.hover();
  await question.getByRole("button", { name: "Copy message" }).click();
  await question.getByText("Copy failed", { exact: true }).waitFor();
  await question.getByRole("button", { name: "Copy message" }).waitFor();
  assert.equal(await page.locator(".answer-actions").count(), 3);
  await page.setViewportSize({ width: 390, height: 720 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../code.png"), scale: "css" });
  }
}

async function checkDelete(page, name) {
  const chat = page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog", { name: "Delete chat?" });
  await chat.click({ button: "right" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem"
    && document.activeElement.textContent === "Rename");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await dialog.getByText(name, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Cancel");
  await page.keyboard.press("Escape");
  assert.ok(await chat.isVisible());
  await chat.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await chat.count(), 0);
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search chats" });
  await search.fill(name);
  await page.getByText("No matches", { exact: true }).waitFor();
  await search.press("Escape");
}

async function checkRename(page, editor) {
  await editor.press("Control+Alt+r");
  const title = page.getByRole("textbox", { name: "Chat title" });
  assert.equal(await title.inputValue(), "Written while offline");
  await title.fill("Canceled title");
  await title.press("Escape");
  assert.equal(await editor.inputValue(), "Written while offline");
  await page.getByRole("button", { name: "Show sidebar" }).click();
  const first = page.getByRole("listitem").filter({ hasText: "First draft" });
  await first.hover();
  await first.getByRole("button", { name: "Chat options" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  assert.equal(await title.inputValue(), "First draft");
  await title.fill("   ");
  assert.ok(await page.getByRole("button", { name: "Save" }).isDisabled());
  await title.fill("  Notes for later  ");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../rename.png"), scale: "css" });
  }
  await title.press("Enter");
  await page.getByRole("button", { name: "Notes for later" }).waitFor();
  assert.equal(await editor.inputValue(), "Written while offline");
  assert.equal(await page.locator("#selected").textContent(), "private.txt");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search chats" });
  await search.fill("Notes for later");
  await page.getByRole("option", { name: "Notes for later" }).waitFor();
  await search.press("Escape");
}

async function checkDraftFailure(page, editor, path) {
  // Wait until the preceding edit is on disk. Block replacement in this
  // disposable profile without relying on administrator or ACL behavior.
  for (let attempt = 0; attempt < 100; attempt++) {
    if (!/Written while offline|Keep this draft/.test(await readFile(path, "utf8"))) break;
    await delay(50);
  }
  assert.doesNotMatch(await readFile(path, "utf8"), /Written while offline|Keep this draft/);
  const previous = path + ".before";
  await rename(path, previous);
  await mkdir(path);
  await editor.fill("Still here");
  assert.equal(await page.getByRole("button", { name: "Notes for later" }).count(), 1);
  const warning = page.getByRole("alert");
  await warning.getByText(/Couldn’t save drafts.*next edit will retry.*Copy any changes before closing/).waitFor();
  assert.equal(await editor.inputValue(), "Still here");
  assert.match(await readFile(previous, "utf8"), /First draft/);
  await rmdir(path);
  await rename(previous, path);
  await editor.fill("Still here after recovery");
  await warning.waitFor({ state: "hidden" });
  assert.match(await readFile(path, "utf8"), /Still here after recovery/);
}

async function start(cleanup, profile, fixture, binary) {
  const webview = await mkdtemp(join(profile, "browser-"));
  const reservation = createServer();
  const port = await listen(reservation);
  await new Promise(resolve => reservation.close(resolve));
  const app = spawn(binary, [], {
    cwd: profile,
    env: {
      ...process.env,
      RUNVIL_CREDENTIALS_DIR: join(profile, "vault"),
      RUNVIL_ASSISTANT_DATA_DIR: join(profile, "state"),
      OPENROUTER_BASE_URL: fixture.url,
      OPENROUTER_API_KEY: "sk-or-test-only",
      NO_PROXY: "127.0.0.1,localhost",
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
  const browser = await attach(webview, app, port);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent("page");
  page.setDefaultTimeout(8000);
  await page.waitForURL("http://127.0.0.1:*/");
  const origin = page.url();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  return { page, async close(useTitlebar = false) {
    if (useTitlebar) {
      await page.getByRole("button", { name: "Close window" }).click();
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

test("launch, switch drafts, stream replies, recover and close the desktop", { skip: process.platform !== "win32", timeout: 85000 }, async t => {
  const profile = await mkdtemp(join(tmpdir(), "runvil-assistant-"));
  const fixture = await provider(t);
  const cleanup = [];
  t.after(async () => {
    for (const stop of cleanup) await stop();
    await rm(profile, { force: true, recursive: true, maxRetries: 5, retryDelay: 150 });
  });
  const binary = await executable(profile);
  const desktop = await start(cleanup, profile, fixture, binary);
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.getByRole("textbox", { name: "Message" });
  await page.getByRole("button", { name: "Minimize", exact: true }).waitFor();
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT });
  await page.waitForFunction(() => document.activeElement?.id === "prompt");
  await prompt.fill("First draft\nline two");
  await checkMenus(page, prompt);
  await page.getByRole("button", { name: "New chat" }).click();
  assert.equal(await prompt.inputValue(), "");
  await prompt.fill("<b>another draft</b>");
  const recents = page.getByRole("button", { name: "Recents" });
  await recents.click();
  assert.ok(await page.getByRole("button", { name: "First draft" }).isHidden());
  await recents.click();
  await page.getByRole("button", { name: "Next chat", exact: true }).click();
  assert.equal(await prompt.inputValue(), "First draft\nline two");
  await page.getByRole("button", { name: "Previous chat", exact: true }).click();
  assert.equal(await prompt.inputValue(), "<b>another draft</b>");
  await page.getByRole("button", { name: "First draft" }).click();
  assert.equal(await prompt.inputValue(), "First draft\nline two");
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  assert.equal(await page.getByRole("navigation").count(), 0);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await page.getByRole("button", { name: "<b>another draft</b>" }).click();
  assert.equal(await prompt.inputValue(), "<b>another draft</b>");
  await page.keyboard.press("Control+b");
  assert.equal(await page.getByRole("navigation").count(), 0);
  await page.keyboard.press("Control+Alt+ArrowRight");
  assert.equal(await prompt.inputValue(), "First draft\nline two");
  await page.keyboard.press("Control+Alt+ArrowLeft");
  assert.equal(await prompt.inputValue(), "<b>another draft</b>");
  await prompt.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search chats" });
  await search.fill("unmatched words");
  await page.getByText("No matches", { exact: true }).waitFor();
  await search.press("Enter");
  assert.ok(await search.isVisible());
  await search.press("Escape");
  assert.equal(await prompt.inputValue(), "<b>another draft</b>");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await search.fill("LINE TWO");
  assert.equal(await page.getByRole("option").count(), 1);
  await page.getByRole("option", { name: "First draft" }).click();
  assert.equal(await prompt.inputValue(), "First draft\nline two");
  await prompt.press("Control+k");
  await search.fill("draft");
  assert.equal(await page.getByRole("option").count(), 2);
  await search.press("ArrowDown");
  assert.equal(await page.getByRole("option", { selected: true }).textContent(), "First draft");
  await search.press("ArrowUp");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../search.png"), scale: "css" });
  }
  await search.press("Enter");
  assert.equal(await prompt.inputValue(), "<b>another draft</b>");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "prompt");
  await page.keyboard.press("Control+Shift+s");
  assert.equal(await page.getByRole("navigation").count(), 1);
  await prompt.fill("Hello there");
  await prompt.press("Enter");
  await checkCatalog(page, fixture);
  assert.equal(await prompt.inputValue(), "Hello there");
  await prompt.press("Enter");
  const answer = page.locator(".answer").last();
  const activity = page.locator(".activity").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges[0].path, "/v1/chat/completions");
  assert.equal(fixture.exchanges[0].model, "vendor/fixture");
  assert.equal(await page.locator("#current-title").textContent(), "Hello there");
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "Chat title" }).press("Escape");
  assert.equal(await page.locator(".running").count(), 1);
  const surface = await page.locator("main").boundingBox();
  const composer = await page.locator(".composer").boundingBox();
  assert.equal(Math.round(surface.x), 250);
  assert.equal(Math.round(surface.y), 34);
  assert.equal(Math.round(composer.width), 708);
  assert.ok(Math.abs(composer.y + composer.height - 744) <= 1);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../thread.png"), scale: "css" });
  }
  await prompt.press("Control+Shift+Delete");
  const confirm = page.getByRole("dialog", { name: "Delete chat?" });
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await confirm.getByText(/Finish or stop the running request/).waitFor();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "First draft" }).click();
  fixture.finish(" <world>", 8000);
  assert.equal(await prompt.inputValue(), "First draft\nline two");
  await page.getByRole("button", { name: "Hello there" }).click();
  await activity.getByText(/Worked for/).waitFor();
  const usage = page.getByRole("img", { name: "Context usage: 25%" });
  await usage.waitFor();
  await usage.hover();
  await page.getByRole("tooltip").getByText("8k / 32k tokens used").waitFor();
  await usage.press("Escape");
  assert.equal(await answer.textContent(), "Hello <world>");
  assert.equal(await answer.locator("world").count(), 0);
  await prompt.fill("cancel this");
  await page.getByRole("button", { name: "Send" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await activity.getByText("Stopped").waitFor();
  assert.equal(await prompt.inputValue(), "cancel this");
  await prompt.fill("next question");
  await prompt.press("Shift+Enter");
  await prompt.press("2");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(fixture.exchanges[2].messages.map(m => m.role), ["user", "assistant", "user"]);
  assert.match(JSON.stringify(fixture.exchanges[2].messages), /Hello <world>/);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[2].messages), /cancel this/);
  await prompt.fill("Already writing");
  fixture.finish();
  await activity.getByText(/Worked for/).waitFor();
  assert.equal(await prompt.inputValue(), "Already writing");
  const last = await page.locator("article").last().boundingBox();
  assert.ok(Math.abs(last.x - composer.x) <= 1, "long transcripts align with the input");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../chat.png") });
  }
  await checkAttachment(page, fixture, profile);
  const image = await checkImages(page);
  fixture.fail();
  await prompt.press("Enter");
  await activity.getByText(/model request failed/i).waitFor();
  assert.equal(await prompt.inputValue(), "Already writing");
  assert.doesNotMatch(await page.locator("body").textContent(), /sensitive test error/);
  assert.equal(await page.locator("#selected").textContent(), "example.rs");
  const sent = JSON.stringify(fixture.exchanges[3].messages.at(-1));
  assert.match(sent, /Attached file: example.rs/);
  assert.match(sent, /fn café/);
  assert.doesNotMatch(sent, /wrong file|fakepath|paste.png|photo.jpg/);
  assert.equal(await page.locator("#selected img").getAttribute("src"), image);
  const pictures = index => fixture.exchanges[index].messages.at(-1).content
    .filter(item => item.type === "image_url").map(item => item.image_url.url);
  assert.deepEqual(pictures(3), [image]);
  await checkFormattedReply(page, prompt, fixture);
  assert.deepEqual(pictures(4), [image]);
  assert.equal(await page.locator(".question img").count(), 2);
  const gallery = page.getByRole("dialog", { name: "Image preview" });
  await page.locator(".question img").last().click();
  await gallery.getByRole("img", { name: "paste.png" }).waitFor();
  // Neither another message's screenshot nor the failed turn is in this group.
  assert.equal(await gallery.getByRole("button").count(), 1);
  await gallery.getByRole("button", { name: "Close image preview" }).click();
  await gallery.waitFor({ state: "hidden" });
  assert.ok(await page.locator("#selected").isHidden());
  assert.equal(await page.locator(".question .file").count(), 2);
  await checkScrolling(page, prompt, fixture);
  await checkShell(page, prompt, fixture);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await checkDelete(page, "Hello there");
  assert.equal(await prompt.inputValue(), "Keep this draft");
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await page.getByRole("button", { name: "New chat" }).click();
  await page.getByTitle("Select model").click();
  await page.getByRole("button", { name: /vendor\/fixture.*Recent/i }).click();
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/fixture");
  let failNext = true;
  let connection;
  let inspections = 0;
  await page.routeWebSocket("**/socket", socket => {
    if (failNext) {
      failNext = false;
      return socket.close();
    }
    const server = socket.connectToServer();
    connection = socket;
    server.onMessage(message => {
      const event = JSON.parse(message);
      if (event.kind === "levels" && event.model === "openrouter/vendor/fixture") {
        inspections++;
        event.levels = inspections === 1 ? ["high"] : ["low"];
      }
      if (event.kind === "ready") {
        event.models = {
          default: "openrouter/vendor/fixture",
          fast: "openrouter/vendor/swift",
          small: "openrouter/vendor/swift",
        };
      }
      socket.send(JSON.stringify(event));
    });
  });
  await page.reload();
  const reconnect = page.getByRole("button", { name: "Reconnect" });
  await reconnect.waitFor();
  await prompt.fill("Written while offline");
  const maximize = page.getByRole("button", { name: "Maximize", exact: true });
  const restore = page.getByRole("button", { name: "Restore", exact: true });
  await maximize.click();
  await restore.click();
  await maximize.waitFor();
  assert.ok(await reconnect.isVisible());
  await reconnect.click();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  assert.equal(await prompt.inputValue(), "Written while offline");
  const levels = page.getByRole("combobox", { name: "Reasoning effort" });
  await levels.waitFor();
  assert.deepEqual(await levels.locator("option").allTextContents(), ["Default", "High"]);
  await page.getByTitle("Select model").click();
  const group = page.getByRole("group", { name: "Available models" });
  assert.equal(await group.getByRole("button").count(), 2);
  assert.equal(await group.getByRole("button", { name: /fast, small/ }).count(), 1);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/swift");
  assert.equal(await prompt.inputValue(), "Written while offline");
  await page.getByTitle("Select model").click();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/swift");
  await page.getByRole("button", { name: "New chat" }).click();
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/fixture");
  assert.deepEqual(await levels.locator("option").allTextContents(), ["Default", "High"]);
  assert.equal(inspections, 1);
  await connection.close();
  await reconnect.click();
  await levels.waitFor();
  assert.deepEqual(await levels.locator("option").allTextContents(), ["Default", "Low"]);
  assert.equal(inspections, 2);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await page.getByRole("button", { name: "Written while offline" }).click();
  await page.locator("#source").setInputFiles([{
    name: "private.txt", mimeType: "text/plain", buffer: Buffer.from("excluded-attachment"),
  }, {
    name: "paste.png", mimeType: "image/png", buffer: Buffer.from(image.split(",")[1], "base64"),
  }]);
  await page.locator("#selected").getByText("private.txt").waitFor();
  await page.locator("#selected").getByRole("img", { name: "paste.png" }).waitFor();
  await checkRename(page, prompt);
  const count = fixture.exchanges.length;
  // Keep an unfinished asset request open during shutdown. The window
  // must close and save the latest draft without waiting for its headers.
  const partial = createConnection(Number(new URL(page.url()).port), "127.0.0.1");
  try {
    await once(partial, "connect");
    partial.on("error", error => {
      if (error.code !== "ECONNRESET") throw error;
    });
    partial.write("GET /app.css HTTP/1.1\r\nHost: ");
    await desktop.close(true);
  } finally {
    partial.destroy();
  }
  const path = join(profile, "state", "drafts.json");
  const contents = await readFile(path, "utf8");
  assert.doesNotMatch(contents, /private.txt|excluded-attachment|Hello there|printf|café|sk-or-test|paste.png|data:image/);
  assert.match(contents, /Written while offline/);
  const second = await start(cleanup, profile, fixture, binary);
  const editor = second.page.getByRole("textbox", { name: "Message" });
  assert.equal(await editor.inputValue(), "Written while offline");
  assert.equal(await second.page.locator("#model-name").textContent(), "openrouter/vendor/swift");
  assert.ok(await second.page.locator("#selected").isHidden());
  assert.equal(fixture.exchanges.length, count);
  await editor.click();
  await editor.selectText();
  assert.equal(await editor.evaluate(node => node.selectionEnd - node.selectionStart), "Written while offline".length);
  await editor.press("Backspace");
  assert.equal(await editor.inputValue(), "");
  assert.equal(await second.page.getByRole("button", { name: "Written while offline" }).count(), 0);
  await second.page.getByRole("button", { name: "Notes for later" }).click();
  assert.equal(await editor.inputValue(), "First draft\nline two");
  await checkDelete(second.page, "Keep this draft");
  assert.equal(await editor.inputValue(), "First draft\nline two");
  await checkDraftFailure(second.page, editor, path);
  await editor.press("Control+Shift+Delete");
  const removal = second.page.getByRole("dialog", { name: "Delete chat?" });
  await removal.getByText("Notes for later", { exact: true }).waitFor();
  await removal.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await removal.waitFor({ state: "hidden" });
  assert.equal(await editor.inputValue(), "");
  assert.equal(await second.page.evaluate(() => document.activeElement?.id), "prompt");
  await second.page.keyboard.press("Alt+v");
  await second.page.getByRole("menuitem", { name: "Light theme" }).click();
  const openSections = async page => {
    await page.getByRole("button", { name: "Chat sidebar options" }).click();
    await page.getByRole("menuitem", { name: "Show sections" }).press("ArrowRight");
  };
  await openSections(second.page);
  await second.page.getByRole("menuitemcheckbox", { name: "Projects" }).click();
  assert.ok(await second.page.locator("#project-group").isHidden());
  await second.close();
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), {
    items: [], selected: null, appearance: { light: true, hideProjects: true, hidePinned: false },
  });
  const reopened = await start(cleanup, profile, fixture, binary);
  assert.equal(await reopened.page.locator("main").evaluate(node => getComputedStyle(node).backgroundColor), "rgb(255, 255, 255)");
  assert.ok(await reopened.page.locator("#project-group").isHidden());
  await openSections(reopened.page);
  const projects = reopened.page.getByRole("menuitemcheckbox", { name: "Projects" });
  assert.equal(await projects.getAttribute("aria-checked"), "false");
  assert.equal(await reopened.page.getByRole("menuitemcheckbox", { name: "Pinned" }).getAttribute("aria-checked"), "true");
  await projects.click();
  await reopened.page.getByRole("button", { name: "Add new project" }).waitFor();
  await reopened.close(true);
  assert.equal(JSON.parse(await readFile(path, "utf8")).appearance.hideProjects, false);
  const original = await readFile(path, "utf8");
  // The same unavailable state is reported if the desktop can't locate
  // its data directory. Never "repair" an unreadable file on shutdown.
  await writeFile(path, "{incomplete");
  const unavailable = await start(cleanup, profile, fixture, binary);
  const warning = unavailable.page.locator("#draft-warning");
  await warning.waitFor();
  assert.equal(await warning.textContent(), "Drafts unavailable. This window will keep changes in memory.");
  assert.ok(await unavailable.page.locator("#add-project").isDisabled());
  await unavailable.page.locator("#prompt").fill("Temporary text");
  await unavailable.page.keyboard.press("Control+n");
  await unavailable.page.getByRole("button", { name: "Temporary text" }).click();
  assert.equal(await unavailable.page.locator("#prompt").inputValue(), "Temporary text");
  await unavailable.close(true);
  assert.equal(await readFile(path, "utf8"), "{incomplete");
  await writeFile(path, original);
  const recovered = await start(cleanup, profile, fixture, binary);
  assert.ok(await recovered.page.locator("#draft-warning").isHidden());
  assert.ok(await recovered.page.locator("#add-project").isEnabled());
  await recovered.page.locator("#prompt").fill("Storage is working again");
  await recovered.close(true);
  assert.equal(JSON.parse(await readFile(path, "utf8")).items[0].text, "Storage is working again");
});

test("group project drafts and reopen the selected chat", { skip: process.platform !== "win32", timeout: 50000 }, async t => {
  const profile = await mkdtemp(join(tmpdir(), "runvil-project-"));
  const cleanup = [];
  t.after(async () => {
    for (const stop of cleanup) await stop();
    await rm(profile, { force: true, recursive: true, maxRetries: 5, retryDelay: 150 });
  });
  const fixture = await provider(t);
  const binary = await executable(profile);
  const project = { name: "Runvil", id: "local", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  await mkdir(join(profile, "state"));
  const state = join(profile, "state", "drafts.json");
  const items = Array.from({ length: 14 }, (_, index) => ({
    text: "Older chat " + (index + 1), model: "", project: project.id,
  }));
  await writeFile(state, JSON.stringify({ items, selected: null, projects: [project] }));
  const first = await start(cleanup, profile, fixture, binary);
  const { page } = first;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.fill("Outside the project");
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Open Folder…" }).waitFor();
  await page.keyboard.press("Escape");
  const folder = page.getByRole("group", { name: "Runvil", exact: true });
  const create = folder.getByRole("button", { name: "Start new chat in Runvil" });
  await create.click();
  assert.equal(await editor.inputValue(), "");
  assert.equal(await page.locator("#project-name").innerText(), "Runvil");
  await editor.fill("Teachpad");
  await create.click();
  await editor.fill("runvil-assistant");
  await checkFolderPages(page, folder, editor);
  await folder.getByRole("button", { name: "Collapse folder Runvil" }).click();
  assert.ok(await folder.getByText("Teachpad").isHidden());
  assert.equal(await editor.inputValue(), "runvil-assistant");
  await page.getByRole("button", { name: "Outside the project" }).click();
  await page.keyboard.press("Control+k");
  await page.locator("#query").fill("runvil-assistant");
  await page.keyboard.press("Enter");
  await folder.getByText("Teachpad").waitFor();
  assert.equal(await editor.inputValue(), "runvil-assistant");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../projects.png"), scale: "css" });
  }
  await folder.getByText("Teachpad").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  assert.equal(await editor.inputValue(), "runvil-assistant");
  await page.getByRole("list", { name: "Pinned chats" }).getByText("Teachpad").waitFor();
  assert.equal(await folder.getByText("Teachpad").count(), 0);
  assert.equal(await folder.locator("li:visible").count(), 5);
  await checkSidebarOptions(page, folder, editor);
  await page.getByRole("button", { name: "Pinned", exact: true }).click();
  assert.ok(await page.locator("#pinned").isHidden());
  await first.close(true);
  const saved = JSON.parse(await readFile(state, "utf8"));
  assert.deepEqual(saved.projects, [project]);
  assert.equal(saved.items[saved.selected].project, project.id);
  assert.equal(saved.items.find(item => item.text === "Teachpad").pinned, true);
  assert.equal(saved.items.find(item => item.text === "Outside the project").project, null);
  const second = await start(cleanup, profile, fixture, binary);
  const group = second.page.getByRole("group", { name: "Runvil", exact: true });
  const pinned = second.page.getByRole("list", { name: "Pinned chats" });
  await pinned.getByText("Teachpad").click({ button: "right" });
  await second.page.getByRole("menuitem", { name: "Unpin" }).press("Enter");
  assert.ok(await pinned.isHidden());
  await group.getByText("Teachpad").waitFor();
  assert.equal(await group.locator("[aria-current]").textContent(), "runvil-assistant");
  await checkTimeline(second.page, fixture);
  const current = second.page.getByRole("button", { name: "Current chat options" });
  await current.click();
  await second.page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await pinned.getByText("runvil-assistant").waitFor();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await second.page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../pinned.png"), scale: "css" });
  }
  await checkProjectRead(second.page, fixture, project, profile);
  await current.click();
  await second.page.getByRole("menuitem", { name: "Unpin" }).click();
  await group.getByText("runvil-assistant").waitFor();
  await checkListing(second.page, fixture, project);
  assert.ok(await second.page.locator("#message-nav").isHidden());
  await checkGlob(second.page, fixture, project);
  await checkMessageNavigation(second.page);
  await checkGrep(second.page, fixture, project);
  await group.getByRole("button", { name: "Project options" }).click();
  await second.page.getByRole("menuitem", { name: "Remove project" }).click();
  const dialog = second.page.getByRole("dialog", { name: "Remove Runvil?" });
  await dialog.getByText(/existing chats won't be deleted/).waitFor();
  await dialog.getByRole("button", { name: "Cancel" }).press("Enter");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await group.isVisible());
  await group.getByRole("button", { name: "Collapse folder Runvil" }).click({ button: "right" });
  await second.page.getByRole("menuitem", { name: "Remove project" }).press("Enter");
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await group.count(), 0);
  const recents = second.page.locator("#chats");
  assert.equal(await recents.locator("li:visible").count(), 17);
  assert.equal(await recents.locator("[aria-current]").textContent(), "runvil-assistant");
  await second.page.getByText("Hello from the approved line.", { exact: true }).waitFor();
  assert.equal(await readFile(join(project.path, "skip.txt"), "utf8"), "not shared");
  await second.page.locator("#prompt").fill("Continue without a folder");
  await second.page.locator("#prompt").press("Enter");
  const answer = second.page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).tools), /\/project\//);
  fixture.finish(" again", undefined, "length");
  await answer.getByText("Hello again", { exact: true }).waitFor();
  const incomplete = second.page.locator("article").last().getByText(/Worked for .*Incomplete/);
  await incomplete.waitFor();
  assert.match(await incomplete.getAttribute("title"), /included in follow-ups/);
  assert.match(await incomplete.getAttribute("aria-description"), /ask the model to continue/);
  await second.page.locator("#prompt").fill("Continue please");
  await second.page.locator("#prompt").press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const followup = fixture.exchanges.at(-1).messages;
  assert.deepEqual(followup.slice(-3).map(m => m.role), ["user", "assistant", "user"]);
  assert.equal(followup.filter(m => JSON.stringify(m.content).includes("Continue without a folder")).length, 1);
  assert.equal(followup.filter(m => JSON.stringify(m.content).includes("Hello again")).length, 1);
  assert.match(JSON.stringify(followup.at(-1)), /Continue please/);
  fixture.finish(" continued");
  await answer.getByText("Hello continued", { exact: true }).waitFor();
  const pasteEditor = second.page.locator("#prompt");
  const pasted = "Unabridged clipboard text\n".repeat(200);
  assert.equal(await pasteText(pasteEditor, pasted), false);
  await pasteEditor.fill("Explain this paste");
  await pasteEditor.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const request = JSON.stringify(fixture.exchanges.at(-1).messages.at(-1));
  assert.match(request, /Attached file: Pasted text\.txt/);
  assert.equal(request.split(JSON.stringify(pasted).slice(1, -1)).length, 2);
  await second.page.locator(".question .paste").getByText("Pasted text", { exact: true }).waitFor();
  assert.equal(await second.page.getByRole("button", { name: "Show in text field" }).count(), 0);
  fixture.finish(" pasted");
  await answer.getByText("Hello pasted", { exact: true }).waitFor();
  await recents.getByText("Teachpad").click();
  assert.equal(await second.page.locator("#prompt").inputValue(), "Teachpad");
  assert.ok(await second.page.locator("#project-name").isHidden());
  await second.page.keyboard.press("Control+n");
  assert.ok(await second.page.locator("#project-name").isHidden());
  await second.close(true);
  const after = JSON.parse(await readFile(state, "utf8"));
  assert.doesNotMatch(JSON.stringify(after), /Unabridged clipboard text/);
  assert.equal(after.projects, undefined);
  assert.equal(after.items.find(item => item.text === "Teachpad").project, null);
  const third = await start(cleanup, profile, fixture, binary);
  assert.equal(await third.page.locator("#projects .project").count(), 0);
  await third.page.locator("#chats").getByText("Teachpad").click();
  assert.equal(await third.page.locator("#prompt").inputValue(), "Teachpad");
  await third.close(true);
});

async function checkSidebarOptions(page, folder, editor) {
  const options = page.getByRole("button", { name: "Chat sidebar options" });
  const show = page.getByRole("menuitem", { name: "Show sections" });
  const projects = page.getByRole("menuitemcheckbox", { name: "Projects" });
  const pins = page.getByRole("menuitemcheckbox", { name: "Pinned" });
  await options.click();
  await show.hover();
  await projects.waitFor();
  assert.equal(await projects.getAttribute("aria-checked"), "true");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../sections.png"), scale: "css" });
  }
  await projects.click();
  assert.ok(await folder.isHidden());
  assert.equal(await editor.inputValue(), "runvil-assistant");
  await page.keyboard.press("Control+k");
  await page.locator("#query").fill("Older chat 4");
  await page.getByRole("option", { name: "Older chat 4" }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await editor.inputValue(), "runvil-assistant");
  await options.press("Enter");
  await show.press("ArrowRight");
  await pins.press("ArrowDown");
  assert.equal(await projects.getAttribute("aria-checked"), "false");
  assert.ok(await projects.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Enter");
  await folder.getByText("runvil-assistant").waitFor();
  await page.setViewportSize({ width: 390, height: 758 });
  await page.getByRole("button", { name: "Show sidebar" }).click();
  // The first measurement in the same task as opening previously
  // returned the desktop coordinates until the toggle handler ran.
  const firstFrame = await options.evaluate(button => {
    button.click();
    document.querySelector("#sidebar-menu [aria-haspopup]").click();
    const first = document.querySelector("#sidebar-menu").getBoundingClientRect();
    const second = document.querySelector("#sections-menu").getBoundingClientRect();
    const bottom = button.getBoundingClientRect().bottom;
    return first.left >= 0 && second.left >= first.right - 1 && second.right <= innerWidth
      && Math.abs(first.top - bottom) < 1 && Math.abs(second.top - bottom) < 1;
  });
  assert.ok(firstFrame);
  await page.setViewportSize({ width: 350, height: 720 });
  assert.ok(await pins.evaluate(node => node.getBoundingClientRect().right <= innerWidth));
  await page.setViewportSize({ width: 390, height: 758 });
  await pins.press("ArrowLeft");
  await show.press("Escape");
  await show.waitFor({ state: "hidden" });
  await options.click();
  await show.click();
  await pins.waitFor();
  assert.ok(await pins.evaluate(node => node.getBoundingClientRect().right <= innerWidth));
  await pins.click();
  assert.ok(await page.locator("#pinned-group").isHidden());
  await options.click();
  await show.hover();
  await pins.waitFor();
  assert.equal(await pins.getAttribute("aria-checked"), "false");
  await pins.press("ArrowLeft");
  assert.ok(await pins.isHidden());
  await show.press("ArrowRight");
  await pins.press("Space");
  await page.getByRole("list", { name: "Pinned chats" }).getByText("Teachpad").waitFor();
  await page.setViewportSize({ width: 1121, height: 758 });
}

async function checkFolderPages(page, folder, editor) {
  const visible = folder.locator("li:visible");
  const more = folder.getByRole("button", { name: "Show more" });
  const less = folder.getByRole("button", { name: "Show less" });
  assert.equal(await visible.count(), 5);
  await more.press("Enter");
  assert.equal(await visible.count(), 15);
  await more.click();
  assert.equal(await visible.count(), 16);
  await less.press("Space");
  assert.equal(await visible.count(), 5);
  assert.equal(await editor.inputValue(), "runvil-assistant");
  await page.keyboard.press("Control+k");
  await page.locator("#query").fill("Older chat 1");
  await page.getByRole("option", { name: "Older chat 1", exact: true }).click();
  await folder.locator("[aria-current]").waitFor();
  assert.ok(await folder.locator("[aria-current]").evaluate(node => {
    const viewport = node.closest(".chat-lists").getBoundingClientRect();
    const bounds = node.getBoundingClientRect();
    return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom;
  }));
  assert.equal(await editor.inputValue(), "Older chat 1");
  assert.equal(await visible.count(), 16);
  await folder.getByText("runvil-assistant", { exact: true }).click();
  await less.click();
  assert.equal(await visible.count(), 5);
}

async function checkTimeline(page, fixture) {
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.getByTitle("Select model").click();
  await page.getByRole("textbox", { name: "Runvil model" }).fill("openrouter/vendor/fixture");
  await page.getByRole("button", { name: "Use model" }).click();
  fixture.announce("I’ll write a sample file and check the result.", "printf 'first line' > /sample");
  await page.locator("#prompt").press("Enter");
  const row = page.locator("article").last();
  const allow = row.getByRole("button", { name: "Allow once" });
  await allow.waitFor();
  fixture.announce("The file is ready. I’ll use `Read` to verify its contents.", { path: "/sample" });
  await allow.click();
  await row.getByText("Allow Runvil to read this file?").waitFor();
  assert.equal(await row.locator(".activity").evaluate(node => node.getAnimations().length), 0);
  await row.getByText("Ran a command", { exact: true }).waitFor();
  fixture.pause();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await allow.click();
  const thinking = row.getByRole("status").filter({ hasText: "Thinking" });
  await thinking.waitFor();
  await page.waitForFunction(() => document.querySelector(".thinking")?.getAnimations().length === 1);
  const timing = await thinking.evaluate(node => node.getAnimations()[0].effect.getTiming());
  assert.equal(timing.delay, 600);
  assert.equal(timing.duration, 3000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await thinking.evaluate(node => getComputedStyle(node).animationName), "none");
  assert.notEqual(await thinking.evaluate(node => getComputedStyle(node).color), "rgba(0, 0, 0, 0)");
  await page.emulateMedia({ reducedMotion: null });
  const timeline = row.locator(".history");
  const events = timeline.locator(":scope > .progress-message, :scope > details > summary");
  assert.deepEqual(await events.allTextContents(), [
    "I’ll write a sample file and check the result.", "Ran a command",
    "The file is ready. I’ll use Read to verify its contents.", "Read a file",
  ]);
  assert.equal(await timeline.locator(".progress-message code").textContent(), "Read");
  assert.equal(await row.locator(".answer").textContent(), "");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../timeline.png"), scale: "css" });
  }
  await row.getByText("Read a file", { exact: true }).press("Enter");
  await row.getByText("Read · /sample", { exact: true }).click();
  await row.locator(".output").last().getByText("first line").waitFor();
  for (let i = 0; i < 150 && fixture.exchanges.length < 3; i++) await delay(30);
  assert.equal(fixture.exchanges.length, 3);
  fixture.finish("The first line matches.");
  const worked = row.getByText(/Worked for/);
  await worked.waitFor();
  assert.equal(await row.locator(".thinking").count(), 0);
  assert.ok(await row.locator(".output").last().isVisible());
  assert.equal(await row.locator(".answer").textContent(), "The first line matches.");
  await worked.click();
  assert.ok(await timeline.getByText("Read a file", { exact: true }).isHidden());
  await worked.press("Enter");
  assert.ok(await row.locator(".output").last().isVisible());
  assert.equal(await events.count(), 4);
}

async function checkProjectRead(page, fixture, project, profile) {
  const text = "other line\napproved content\nlast line";
  await writeFile(join(project.path, "note.txt"), text);
  await writeFile(join(project.path, "skip.txt"), "not shared");
  const outside = join(profile, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "other.txt"), "outside file");
  await symlink(outside, join(project.path, "linked"), "junction");
  fixture.requestCommands(
    { path: "/project/linked/other.txt" },
    { path: "/project/note.txt", offset: 2, limit: 1 },
    { path: "/project/skip.txt" },
    "cat /project/note.txt",
  );
  const prompt = page.locator("#prompt");
  await prompt.fill("Check line two in note.txt");
  await prompt.press("Enter");
  const card = page.getByRole("region", { name: "File read approval" });
  await card.getByText("/project/linked/other.txt", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("/project/note.txt", { exact: true }).waitFor();
  await card.getByText(/Project Runvil · Read-only · Offset 2 · Limit 1/).waitFor();
  await card.getByText(/result will be sent to the model/).waitFor();
  const other = page.locator("#projects").getByText("Teachpad", { exact: true });
  await other.click();
  assert.equal(await prompt.inputValue(), "Teachpad");
  const waiting = page.getByTitle("File read approval (Ctrl+Alt+A)");
  assert.equal(await waiting.textContent(), "runvil-assistant");
  assert.equal(await waiting.getAttribute("aria-description"), "File read approval");
  await page.getByText("File read approval · Ctrl+Alt+A").waitFor();
  await page.keyboard.press("Control+Alt+a");
  await card.waitFor();
  assert.ok(await card.evaluate(node => node === document.activeElement));
  assert.equal(await prompt.inputValue(), "");
  const request = fixture.exchanges.at(-1);
  assert.match(request.tools.find(tool => tool.function.name === "Read").function.description, /\/project\//);
  assert.doesNotMatch(JSON.stringify(request.messages), /approved content|not shared/);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-read.png"), scale: "css" });
  }
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("/project/skip.txt", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  const shell = page.getByRole("region", { name: "Command approval" });
  await shell.getByText(/In-memory files only/).waitFor();
  assert.equal(await waiting.count(), 0);
  await page.getByTitle("Command approval (Ctrl+Alt+A)").waitFor();
  await shell.getByRole("button", { name: "Allow once" }).click();
  const row = page.locator("article").last();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const sent = fixture.exchanges.at(-1).messages;
  assert.equal(sent.at(-4).role, "tool");
  assert.match(JSON.stringify(sent.at(-4)), /Could not read this file/);
  assert.doesNotMatch(JSON.stringify(sent), /outside file/);
  assert.match(JSON.stringify(sent.at(-3)), /approved content/);
  assert.match(JSON.stringify(sent.at(-2)), /declined/);
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /approved content/);
  assert.doesNotMatch(JSON.stringify(sent), /other line|last line|not shared/);
  assert.ok(!JSON.stringify(sent).includes(profile.split("\\").at(-1)));
  fixture.finish(" from the approved line.");
  await row.getByText(/Worked for/).click();
  await row.getByText("Read failed · /project/linked/other.txt", { exact: true }).waitFor();
  await row.getByText("Read a file", { exact: true }).click();
  await row.getByText("Read · /project/note.txt", { exact: true }).click();
  await row.locator(".output").getByText("approved content").waitFor();
  assert.equal(await readFile(join(project.path, "note.txt"), "utf8"), text);
}

async function checkListing(page, fixture, project) {
  await mkdir(join(project.path, "src"));
  await mkdir(join(project.path, ".git"));
  await writeFile(join(project.path, "src", "example.rs"), "private program text");
  await writeFile(join(project.path, ".git", "internal"), "private metadata");
  fixture.requestCommands(
    { target_directory: "/project", ignore_globs: ["*.txt"] },
    { target_directory: "/project/src" },
  );
  await page.locator("#prompt").fill("What source files are here?");
  await page.locator("#prompt").press("Enter");
  const card = page.getByRole("region", { name: "Directory listing approval" });
  await card.getByText("/project", { exact: true }).waitFor();
  await card.getByText(/Project Runvil · Include subfolders · Exclude \*\.txt/).waitFor();
  await card.getByText(/File and folder names will be sent to the model/).waitFor();
  const offered = fixture.exchanges.at(-1).tools.map(t => t.function.name);
  assert.deepEqual(offered, ["Shell", "Read", "ListDir", "Glob", "Grep"]);
  for (const { function: tool } of fixture.exchanges.at(-1).tools) {
    if (tool.name === "Grep") assert.ok(tool.parameters.required.includes("path"));
    if (["Glob", "ListDir"].includes(tool.name)) assert.ok(tool.parameters.required.includes("target_directory"));
  }
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../listing.png"), scale: "css" });
  }
  await card.getByRole("button", { name: "Allow once" }).press("Enter");
  await card.getByText("/project/src", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  const row = page.locator("article").last();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges.at(-1).messages;
  const tree = JSON.stringify(messages.at(-2));
  assert.match(tree, /example\.rs/);
  assert.doesNotMatch(tree, /private program text|internal|\.git|note\.txt|other\.txt|skip\.txt/);
  assert.match(JSON.stringify(messages.at(-1)), /declined this directory listing/);
  fixture.finish(" from the directory.");
  await row.getByText(/Worked for/).click();
  await row.getByText("Listed files", { exact: true }).press("Enter");
  await row.getByText("ListDir · /project", { exact: true }).click();
  await row.locator(".output").getByText(/example\.rs/).waitFor();
}

async function checkGlob(page, fixture, project) {
  await writeFile(join(project.path, "outside.rs"), "outside program");
  await writeFile(join(project.path, "src", "notes.md"), "other private text");
  fixture.requestCommands(
    { target_directory: "/project/src", glob_pattern: "*.rs" },
    { target_directory: "/project", glob_pattern: "*.md" },
  );
  await page.locator("#prompt").fill("Which Rust files are under src?");
  await page.locator("#prompt").press("Enter");
  const card = page.getByRole("region", { name: "File search approval" });
  await card.getByText("*.rs", { exact: true }).waitFor();
  await card.getByText(/Glob · Project Runvil · \/project\/src · Include subfolders/).waitFor();
  await card.getByText(/Matching file paths will be sent to the model/).waitFor();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../glob.png"), scale: "css" });
  }
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("*.md", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Deny" }).press("Enter");
  const row = page.locator("article").last();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges.at(-1).messages;
  const paths = JSON.stringify(messages.at(-2));
  assert.match(paths, /\/project\/src\/example\.rs/);
  assert.doesNotMatch(paths, /outside|private|notes|\.git/);
  assert.match(JSON.stringify(messages.at(-1)), /declined this file search/);
  fixture.finish(" from the file search.");
  await row.getByText(/Worked for/).click();
  await row.getByText("Searched files", { exact: true }).press("Enter");
  await row.getByText("Glob · *.rs", { exact: true }).click();
  await row.locator(".output").getByText("/project/src/example.rs", { exact: true }).waitFor();
}

async function checkMessageNavigation(page) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const rail = page.getByRole("navigation", { name: "User messages" });
  const second = rail.getByRole("button", { name: "Jump to user message 2" });
  const first = rail.getByRole("button", { name: "Jump to user message 1" });
  const preview = rail.getByRole("tooltip");
  const prompt = page.locator("#prompt");
  const log = page.getByRole("log");
  await prompt.fill("Preserve this unsent follow-up");
  await rail.waitFor();
  assert.equal(await rail.getByRole("button").count(), 4);
  const before = await log.evaluate(node => node.scrollTop);
  await second.hover();
  await preview.getByText("Check line two in note.txt").waitFor();
  await preview.getByText("Hello from the approved line.").waitFor();
  assert.equal(await log.evaluate(node => node.scrollTop), before);
  const mark = await second.boundingBox();
  const tip = await preview.boundingBox();
  assert.ok(tip.x >= mark.x + mark.width - 1);
  assert.ok(Math.abs(tip.y + tip.height / 2 - mark.y - mark.height / 2) <= 1);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../messages.png"), scale: "css" });
  }
  await second.click();
  await page.waitForFunction(() => document.querySelectorAll(".question")[1].getAnimations().length > 0);
  await page.waitForFunction(() => {
    const top = document.querySelectorAll(".question")[1].getBoundingClientRect().top;
    return Math.abs(top - document.getElementById("transcript").getBoundingClientRect().top - 28) < 2;
  });
  await second.press("Escape");
  await preview.waitFor({ state: "hidden" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await first.focus();
  await preview.getByText("The first line matches.").waitFor();
  await first.press("Enter");
  assert.equal(await log.evaluate(node => node.scrollTop), 0);
  assert.equal(await log.locator(".question").first().evaluate(node => node.getAnimations().length), 0);
  const third = rail.getByRole("button", { name: "Jump to user message 3" });
  const thirdBox = await third.boundingBox();
  await first.hover();
  await page.mouse.down();
  await page.mouse.move(thirdBox.x - 20, thirdBox.y + thirdBox.height / 2);
  await preview.getByText("What source files are here?").waitFor();
  const destination = await log.evaluate(node => node.scrollTop);
  assert.ok(destination > 0);
  await page.mouse.up();
  assert.equal(await log.evaluate(node => node.scrollTop), destination);
  assert.ok(await log.evaluate(node => Math.abs(node.querySelectorAll(".question")[2].getBoundingClientRect().top
    - node.getBoundingClientRect().top - 28) <= 1));
  await first.click();
  assert.equal(await log.evaluate(node => node.scrollTop), 0);
  await page.setViewportSize({ width: 390, height: 720 });
  await rail.waitFor({ state: "hidden" });
  await prompt.focus();
  await prompt.evaluate(node => node.setSelectionRange(4, 8));
  await prompt.press("Alt+ArrowDown");
  const secondOffset = await log.evaluate(node => node.scrollTop);
  assert.ok(secondOffset > 0);
  assert.ok(await log.evaluate(node => Math.abs(node.querySelectorAll(".question")[1].getBoundingClientRect().top
    - node.getBoundingClientRect().top - 28) <= 1));
  await log.evaluate(node => { node.scrollTop += 80; });
  await prompt.press("Alt+ArrowUp");
  assert.equal(await log.evaluate(node => node.scrollTop), secondOffset);
  await prompt.press("Alt+ArrowUp");
  assert.equal(await log.evaluate(node => node.scrollTop), 0);
  assert.deepEqual(await prompt.evaluate(node => [
    node === document.activeElement, node.selectionStart, node.selectionEnd,
  ]), [true, 4, 8]);
  await page.emulateMedia({ reducedMotion: null });
  await page.setViewportSize({ width: 1121, height: 758 });
  await rail.waitFor();
  await second.hover();
  await preview.waitFor();
  await page.locator("#projects").getByText("Teachpad", { exact: true }).click();
  assert.ok(await rail.isHidden());
  await page.locator("#projects").getByText("runvil-assistant", { exact: true }).click();
  await rail.waitFor();
  assert.ok(await preview.isHidden());
  assert.equal(await prompt.inputValue(), "Preserve this unsent follow-up");
}

async function checkGrep(page, fixture, project) {
  await writeFile(join(project.path, "src", "lib.rs"), "hidden line\npub fn render() {}\nother line");
  await writeFile(join(project.path, "src", "notes.md"), "render private note");
  await writeFile(join(project.path, "outside.rs"), "render private root");
  await symlink(project.path, join(project.path, "src", "back"), "junction");
  fixture.requestCommands(
    { path: "/project/src", pattern: "RENDER", "-i": true, glob: "*.rs" },
    { path: "/project/src/back", pattern: "private" },
    { path: "/project", pattern: "other" },
  );
  await page.locator("#prompt").fill("Find render in Rust sources");
  await page.locator("#prompt").press("Enter");
  const card = page.getByRole("region", { name: "Content search approval" });
  await card.getByText("RENDER", { exact: true }).waitFor();
  await card.getByText(/Grep · Project Runvil · \/project\/src ·/).waitFor();
  await card.getByText(/-i=true/).waitFor();
  await card.getByText(/glob="\*\.rs"/).waitFor();
  await card.getByText(/matching lines and surrounding text/).waitFor();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../grep.png"), scale: "css" });
  }
  await card.getByRole("button", { name: "Allow once" }).press("Enter");
  await card.getByText(/\/project\/src\/back/).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("other", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  const row = page.locator("article").last();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(messages.at(-3)), /2:pub fn render/);
  assert.doesNotMatch(JSON.stringify(messages.slice(-3)), /private note|private root|hidden line|other line/);
  assert.match(JSON.stringify(messages.at(-2)), /requested project path is unavailable/);
  assert.doesNotMatch(JSON.stringify(messages.at(-2)), /Reopen/);
  assert.match(JSON.stringify(messages.at(-1)), /declined this content search/);
  fixture.finish(" from the search.");
  await row.getByText(/Worked for/).click();
  await row.getByText("Searched files", { exact: true }).click();
  await row.getByText("Grep · RENDER", { exact: true }).click();
  await row.getByText(/glob="\*\.rs"/).waitFor();
  await row.locator(".output").getByText(/2:pub fn render/).waitFor();
  await row.getByText("Grep failed · private", { exact: true }).click();
  await row.locator(".output").getByText("The requested project path is unavailable. Check the path and try again.").waitFor();
}
