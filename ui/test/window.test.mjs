import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import { mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "./desktop.mjs";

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
  await selected.locator(".file").filter({ hasText: "omit.txt" }).getByRole("button", { name: "Remove attachment" }).click();
  assert.equal(await selected.locator(".file").count(), 2);
  await source.setInputFiles([file("ignore.txt", "bad batch"), file("REPORT.TXT", "duplicate")]);
  await selected.getByText("Choose files with different names.").waitFor();
  await selected.getByRole("button", { name: "Dismiss" }).click();
  assert.equal(await selected.locator(".file").count(), 2);
  await source.setInputFiles(file("too-big", "x".repeat(1024 * 1024)));
  await selected.getByText("Choose text files totaling 1 MB or less.").waitFor();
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
  const waiting = page.getByRole("button").and(page.getByTitle("Command approval (Ctrl+Alt+A)"));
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
  await row.getByText(/^Ran cat \/report\.txt \/tail\.txt(?: in [1-9]\d*s)?$/).click();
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
  await row.getByText(/^Ran printf pear > \/note(?: in [1-9]\d*s)?$/).click();
  await row.getByText("No output", { exact: true }).waitFor();
  assert.equal(await row.getByRole("button", { name: "Copy output" }).count(), 0);
  await row.getByText("Command failed (cat /note; cat /report.txt)", { exact: true }).click();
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
  await stopped.getByText(/^Ran printf complete(?: in [1-9]\d*s)?$/).click();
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

async function checkTransfers(page, profile) {
  const prompt = page.getByRole("textbox", { name: "Message" });
  const original = await prompt.inputValue();
  const selected = page.locator("#selected");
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
  await attach(Buffer.alloc(1024 * 1024 + 1));
  await page.getByText("Choose a text file of 1 MB or less.").waitFor();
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

test("launch, switch drafts, stream replies, recover and close the desktop", { skip: process.platform !== "win32", timeout: 85000 }, async t => {
  const { profile, fixture, launch } = await session(t);
  const desktop = await launch();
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
  assert.match(JSON.stringify(fixture.exchanges[2].messages[2]), /Workspace for this turn.*No project is connected.*starts empty/);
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
  assert.ok(await gallery.getByRole("button", { name: "Next image" }).isHidden());
  assert.ok(await gallery.getByRole("button", { name: "Previous image" }).isHidden());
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
  await levels.locator('option[value="low"]').waitFor({ state: "attached" });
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
  const second = await launch();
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
    items: [], selected: null, appearance: { light: true, hideProjects: true, hidePinned: false, pinnedProjects: [] },
  });
  const reopened = await launch();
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
  const unavailable = await launch();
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
  const recovered = await launch();
  assert.ok(await recovered.page.locator("#draft-warning").isHidden());
  assert.ok(await recovered.page.locator("#add-project").isEnabled());
  await recovered.page.locator("#prompt").fill("Storage is working again");
  await recovered.close(true);
  assert.equal(JSON.parse(await readFile(path, "utf8")).items[0].text, "Storage is working again");
});
