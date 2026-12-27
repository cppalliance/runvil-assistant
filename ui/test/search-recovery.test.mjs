import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "./desktop.mjs";

async function projectSearch(t, text, contents) {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "demo", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  await writeFile(join(project.path, "notes.md"), contents);
  const draft = { text, project: project.id, model: "openrouter/vendor/fixture" };
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    projects: [project], items: [draft], selected: 0,
  }));

  return { fixture, project, desktop: await launch() };
}

async function copyConversation(page) {
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Copy as Markdown", exact: true }).click();
  await page.getByText("Copied conversation as Markdown", { exact: true }).waitFor();
  return page.evaluate(() => window.copied);
}

test("block invalid project searches and review only the corrected request", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, desktop } = await projectSearch(t, "Find the first sighting",
    "unrelated line\nheron at dawn\nheron at dusk\n");
  const { page } = desktop;
  const log = page.getByRole("log");
  const grep = { path: "/project", pattern: "HERON", "-i": true, head_limit: 1 };
  fixture.requestCommands(
    { target_directory: "/project", glob_pattern: "*.md", hidden_key: "private-glob" },
    { target_directory: "/project", hidden_key: "private-list" },
    { ...grep, "-i": "private-flag" },
    { ...grep, head_limit: -761 },
  );
  // Hold the next response until the model has received the corrections.
  fixture.pause();
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.click();
  await prompt.press("Enter");
  const blocked = log.getByText("Tool request blocked", { exact: true });
  await blocked.nth(3).waitFor();
  assert.equal(await blocked.count(), 4);
  assert.equal(await log.locator(".approval").count(), 0);
  for (let i = 0; i < 100 && !fixture.exchanges[1]; i++) await delay(30);
  const retry = fixture.exchanges[1];
  assert.ok(retry);
  const replies = retry.messages.filter(m => m.role === "tool");
  assert.equal(replies.length, 4);
  for (const [index, tool] of ["Glob", "ListDir", "Grep", "Grep"].entries()) {
    const reason = JSON.parse(replies[index].content).error;
    assert.ok(reason.includes(tool + " needs"));
    await blocked.nth(index).click();
    assert.ok((await log.innerText()).includes(reason));
  }
  const privateArgs = /hidden_key|private-glob|private-list|private-flag|-761/;
  assert.doesNotMatch(JSON.stringify(replies), privateArgs);
  assert.doesNotMatch(await log.textContent(), privateArgs);
  assert.doesNotMatch(JSON.stringify(retry.messages), /heron at dawn|heron at dusk/);

  const call = {
    index: 0, id: "corrected", type: "function",
    function: { name: "Grep", arguments: JSON.stringify(grep) },
  };
  const chunk = { choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: "tool_calls" }] };
  retry.res.end("data: " + JSON.stringify(chunk) + "\n\ndata: [DONE]\n\n");
  const card = page.getByRole("region", { name: "Content search approval" });
  await card.getByText("HERON", { exact: true }).waitFor();
  await card.getByText(/-i=true/).waitFor();
  await card.getByText(/head_limit=1/).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const result = fixture.exchanges[2].messages.at(-1);
  assert.equal(result.role, "tool");
  assert.equal(result.tool_call_id, call.id);
  assert.match(result.content, /2:heron at dawn/);
  assert.doesNotMatch(result.content, /heron at dusk|unrelated line/);
  fixture.finish(" found");
  await page.getByText("Hello found", { exact: true }).waitFor();
  assert.doesNotMatch(await log.textContent(), privateArgs);
  await desktop.close(true);
});

test("Grep suggests a literal search and waits for fresh approval before sharing a matching line", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, desktop } = await projectSearch(t, "Find the warning marker", "[WARN] orchard\nprivate neighbor\n");
  const log = desktop.page.getByRole("log");
  const card = log.getByRole("region", { name: "Content search approval" });
  const allow = card.getByRole("button", { name: "Allow once" });
  const grep = { path: "/project/notes.md", pattern: "[WARN" };
  fixture.requestCommands(grep);
  const prompt = desktop.page.getByRole("textbox", { name: "Message" });
  await prompt.click();
  await prompt.press("Enter");
  await card.getByText(grep.pattern, { exact: true }).waitFor();
  fixture.requestCommands({ ...grep, literal: true });
  await allow.click();

  await card.getByText(/literal=true/).waitFor();
  await card.getByText(grep.pattern, { exact: true }).waitFor();
  const reason = "Grep did not search any files. Check the pattern and filters. To match plain text, use literal=true.";
  await log.getByText("Grep failed · [WARN in /project/notes.md", { exact: true }).click();
  await log.getByText(reason, { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  const retry = fixture.exchanges[1].messages;
  const failed = retry.at(-1);
  assert.equal(failed.role, "tool");
  assert.deepEqual(JSON.parse(failed.content), { error: reason });
  assert.doesNotMatch(JSON.stringify(retry), /orchard|private neighbor/);
  assert.doesNotMatch(await log.textContent(), /orchard|private neighbor/);

  await allow.click();
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  const replies = fixture.exchanges[2].messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 2);
  assert.deepEqual(replies[0], failed);
  assert.match(replies[1].content, /1:\[WARN\] orchard/);
  assert.doesNotMatch(replies[1].content, /private neighbor/);
  fixture.finish(" found");
  await log.getByText("Hello found", { exact: true }).waitFor();
  await desktop.close(true);
});

test("Grep explains a skipped oversized file before a separately approved retry on a smaller file", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, project, desktop } = await projectSearch(t, "Find the heron", "heron at dusk\n");
  const large = Buffer.alloc(16 * 1024 * 1024 + 1, " ");
  large.write("heron in the private log\n");
  const filename = "large activity log from the previous day before the release.log";
  const path = "/project/" + filename;
  await writeFile(join(project.path, filename), large);
  const { page } = desktop;
  await page.setViewportSize({ width: 390, height: 680 });
  const log = page.getByRole("log");
  const card = log.getByRole("region", { name: "Content search approval" });
  const allow = card.getByRole("button", { name: "Allow once" });
  const prompt = page.getByRole("textbox", { name: "Message" });
  fixture.requestCommands({ path, pattern: "heron" });
  await prompt.click();
  await prompt.press("Enter");
  await card.getByText("Project Runvil · " + path).waitFor();

  // The model receives the size notice before requesting a different file.
  fixture.requestCommands({ path: "/project/notes.md", pattern: "heron" });
  await allow.click();
  await card.getByText(/Project Runvil · \/project\/notes\.md/).waitFor();
  const retry = fixture.exchanges[1].messages;
  const skipped = retry.at(-1);
  assert.equal(skipped.role, "tool");
  assert.match(skipped.content, /Searched 0 files\./);
  assert.ok(skipped.content.includes("Skipped 1 entry: 1 file over 16777216 bytes. First: " + path));
  assert.doesNotMatch(JSON.stringify(retry), /heron in the private log|heron at dusk/);
  await log.getByText("Searched files", { exact: true }).click();
  const label = "Grep · heron in " + path;
  const summary = log.getByText(label, { exact: true });
  assert.equal(await summary.getAttribute("title"), label);
  assert.ok(await summary.evaluate(node => node.scrollWidth > node.clientWidth));
  await summary.click();
  await log.getByText("Project Runvil · " + path).waitFor();
  assert.ok(await log.evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.equal(await log.locator(".output code:visible").textContent(), skipped.content);

  await allow.click();
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const replies = fixture.exchanges[2].messages.filter(m => m.role === "tool");
  assert.equal(replies.length, 2);
  assert.deepEqual(replies[0], skipped);
  assert.match(replies[1].content, /1:heron at dusk/);
  fixture.finish(" found");
  await log.getByText("Hello found", { exact: true }).waitFor();
  await log.getByText("Grep · heron in /project/notes.md", { exact: true }).waitFor();
  const markdown = await copyConversation(page);
  assert.deepEqual(markdown.match(/^- Grep .*$/gm), [
    "- Grep `heron` in `" + path + "`",
    "- Grep `heron` in `/project/notes.md`",
  ]);
  assert.doesNotMatch(markdown, /Runvil|Skipped 1 entry|heron in the private log|heron at dusk/);
  await desktop.close(true);
});

test("review and copy literal multiline project searches with distinct LF and CRLF counts", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  // Keep a literal backslash-n alongside each real line break. Grep counts touched lines.
  const lf = "east\\nest\nwest";
  const crlf = "east\\nest\r\nwest";
  const { fixture, desktop } = await projectSearch(t, "Count both line endings",
    [lf, crlf, crlf].join("\n"));
  const { page } = desktop;
  const log = page.getByRole("log");
  const grep = { path: "/project/notes.md", literal: true, output_mode: "count" };
  const searches = [
    { shown: JSON.stringify(lf), count: grep.path + ":2" },
    { shown: JSON.stringify(crlf), count: grep.path + ":4" },
  ];
  fixture.requestCommands(
    { ...grep, pattern: "missing-flag\nprivate" },
    { ...grep, pattern: "hidden-control\n\u202eprivate", multiline: true },
    { ...grep, pattern: lf, multiline: true },
    { ...grep, pattern: crlf, multiline: true },
  );
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.click();
  await prompt.press("Enter");
  const card = log.getByRole("region", { name: "Content search approval" });
  const hidden = /missing-flag|hidden-control/;
  for (const { shown } of searches) {
    await card.getByText(shown, { exact: true }).waitFor();
    assert.equal(await card.locator("pre code").textContent(), shown);
    await card.getByText(/Project Runvil.*\/project\/notes\.md.*multiline=true/).waitFor();
    await card.getByText(/literal=true/).waitFor();
    await card.getByText(/output_mode="count"/).waitFor();
    assert.equal(await log.getByText("Tool request blocked", { exact: true }).count(), 2);
    assert.doesNotMatch(await log.textContent(), hidden);
    assert.equal(fixture.exchanges.length, 1);
    await card.getByRole("button", { name: "Allow once" }).click();
  }
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const replies = fixture.exchanges[1].messages.filter(m => m.role === "tool");
  assert.deepEqual(replies.map(r => r.tool_call_id), ["call0", "call1", "call2", "call3"]);
  for (const reply of replies.slice(0, 2)) assert.match(JSON.parse(reply.content).error, /Grep.*multiline=true/);
  assert.doesNotMatch(JSON.stringify(replies), hidden);
  for (const [i, { count }] of searches.entries()) assert.ok(replies[i + 2].content.includes(count));
  fixture.finish(" counted");
  await page.getByText("Hello counted", { exact: true }).waitFor();

  await log.getByText(/^Worked for /).click();
  await log.getByText("Searched files 2 times", { exact: true }).click();
  for (const [i, { shown, count }] of searches.entries()) {
    const item = log.locator(".tool-group details").nth(i);
    await item.getByText("Grep · " + shown + " in " + grep.path, { exact: true }).click();
    assert.deepEqual(await item.locator("pre code:visible").allTextContents(), [shown, count]);
  }
  const markdown = await copyConversation(page);
  for (const { shown } of searches) assert.ok(markdown.includes("Grep `" + shown + "` in `" + grep.path + "`"));
  assert.doesNotMatch(markdown, hidden);
  await desktop.close(true);
});
