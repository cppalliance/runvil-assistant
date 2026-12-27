import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "./desktop.mjs";

test("block invalid project searches and review only the corrected request", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "demo", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  await writeFile(join(project.path, "notes.md"), "unrelated line\nheron at dawn\nheron at dusk\n");
  const draft = { text: "Find the first sighting", project: project.id, model: "openrouter/vendor/fixture" };
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    projects: [project], items: [draft], selected: 0,
  }));

  const desktop = await launch();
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
