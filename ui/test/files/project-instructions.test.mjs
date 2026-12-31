import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

async function projectSession(t) {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Runvil");
  const file = join(root, "AGENTS.md");
  const reviewed = "# Conventions\r\n\r\nUse **violet** markers.  \r\n";
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(file, reviewed);
  await writeFile(join(root, "AGENTS.override.md"), "Removed override");
  await writeFile(join(root, "docs", "AGENTS.md"), "Nested rules");
  await mkdir(join(profile, "state"));
  const items = ["Other draft", "Review this plan"].map(text => ({
    text, project: "demo", model: "openrouter/vendor/fixture",
  }));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items, selected: 0, projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }],
  })));
  return { desktop: await launch(), fixture, file, reviewed };
}

test("share only the reviewed root instructions for one turn in one project chat", {
  skip: process.platform !== "win32", timeout: 50000,
}, async t => {
  const { desktop, fixture, file, reviewed } = await projectSession(t);
  const { page } = desktop;
  await page.setViewportSize({ width: 390, height: 758 });
  const prompt = page.locator("#prompt");
  const chat = text => page.locator("nav .chat").filter({ hasText: text });
  const panel = page.locator("#file-viewer");
  const toggle = page.locator("#toggle-panel");
  const item = name => panel.getByRole("treeitem", { name, exact: true });
  const source = panel.locator("#file-source");
  const options = panel.locator("#file-options");
  const use = panel.getByRole("menuitem", { name: "Use for this turn", exact: true });
  const chip = page.locator("#project-instructions");
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const privateText = /violet|Edited after review|Removed override|Nested rules/;

  await toggle.click();
  await item("AGENTS.override.md").click();
  await panel.locator("#file-preview").waitFor();
  await options.click();
  assert.ok(await use.isHidden());
  await panel.locator("#rich-preview").click();
  await source.waitFor();
  await options.click();
  await use.click();
  await panel.waitFor({ state: "hidden" });
  await chip.getByText("AGENTS.override.md").waitFor();
  const remove = chip.getByRole("button", { name: "Remove project instructions" });
  for (const control of [chip, remove]) {
    const box = await control.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 391);
  }
  await remove.click();
  assert.ok(await chip.isHidden());

  await page.setViewportSize({ width: 1121, height: 758 });
  await chat("Review this plan").click();
  await toggle.click();
  await item("docs").click();
  await item("AGENTS.md").and(panel.getByTitle("/project/docs/AGENTS.md")).click();
  await options.click();
  await panel.locator("#rich-preview").click();
  await source.waitFor();
  assert.equal(await source.textContent(), "Nested rules");
  await options.click();
  assert.ok(await use.isHidden());
  await page.keyboard.press("Escape");
  await panel.getByRole("textbox", { name: "Filter files" }).focus();
  await item("AGENTS.md").and(panel.getByTitle("/project/AGENTS.md")).click();
  await source.waitFor();
  assert.equal(await source.textContent(), reviewed);
  await writeFile(file, "Edited after review");
  await options.click();
  await use.click();
  await chip.getByText("AGENTS.md").waitFor();
  await chip.getByText("This turn").waitFor();
  assert.equal(fixture.exchanges.length, 0);

  await chat("Other draft").click();
  assert.ok(await panel.isHidden());
  assert.ok(await chip.isHidden());
  await prompt.press("Enter");
  await live();
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), privateText);
  fixture.finish(" other");
  await page.getByText("Hello other").waitFor();

  await chat("Review this plan").click();
  await chip.getByText("AGENTS.md").waitFor();
  assert.equal(await prompt.inputValue(), "Review this plan");
  fixture.requestCommands({ path: "/AGENTS.md" });
  await prompt.press("Enter");
  const shell = page.getByRole("region", { name: "Permission requested · Read" });
  await shell.getByText("/AGENTS.md", { exact: true }).waitFor();
  assert.ok(await chip.isHidden());
  const sent = fixture.exchanges[1].messages;
  // Runvil groups consecutive user messages on this provider's wire.
  assert.deepEqual(sent.map(m => m.role), ["user"]);
  assert.match(sent[0].content, /^Workspace for this turn.*\/project.*\n\nProject instructions/s);
  assert.ok(sent[0].content.endsWith(reviewed + "\n\nReview this plan"));
  const initial = JSON.stringify(sent);
  assert.ok(initial.includes(JSON.stringify(reviewed).slice(1, -1)));
  assert.match(initial, /\/project\/AGENTS\.md/);
  assert.doesNotMatch(initial, /Edited after review|Removed override|Nested rules/);
  await shell.getByRole("button", { name: "Allow once" }).click();
  await live();
  const messages = fixture.exchanges[2].messages;
  assert.deepEqual(messages.slice(0, sent.length), sent);
  assert.match(JSON.stringify(messages), /violet/);
  assert.equal(messages.at(-1).role, "tool");
  assert.doesNotMatch(JSON.stringify(messages.at(-1)), privateText);
  fixture.finish(" reviewed");
  await page.getByText("Hello reviewed").waitFor();
  await page.locator(".question").getByRole("button", { name: "Open file AGENTS.md" }).click();
  await source.waitFor();
  assert.equal(await source.textContent(), reviewed);
  await options.click();
  assert.ok(await use.isHidden());
  await page.keyboard.press("Escape");

  await prompt.fill("Follow up");
  await prompt.press("Enter");
  await live();
  const history = JSON.stringify(fixture.exchanges[3].messages);
  assert.equal(history.match(/Workspace for this turn\./g)?.length, 1);
  assert.match(history, /Review this plan/);
  assert.match(history, /Hello reviewed/);
  assert.doesNotMatch(history, privateText);
  fixture.finish(" again");
  await page.getByText("Hello again").waitFor();
  await desktop.close(true);
});

test("stopping a resumed queue leaves a draft containing only project instructions intact", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { desktop, fixture, file, reviewed } = await projectSession(t);
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt");
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const queue = page.getByRole("region", { name: "Queued messages" });
  const resume = queue.getByRole("button", { name: "Resume" });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await live();
  await prompt.fill("Queued question");
  await prompt.press("Control+Enter");
  await queue.getByText("Queued question").waitFor();
  await stop.click();
  await resume.waitFor();
  await prompt.fill("");

  await page.locator("#toggle-panel").click();
  await page.getByRole("treeitem", { name: "AGENTS.md", exact: true }).click();
  const options = page.locator("#file-options");
  await options.click();
  await page.locator("#rich-preview").click();
  assert.equal(await page.locator("#file-source").textContent(), reviewed);
  await options.click();
  await page.getByRole("menuitem", { name: "Use for this turn" }).click();
  const chip = page.locator("#project-instructions").getByText("AGENTS.md", { exact: true });
  await chip.waitFor();
  await writeFile(file, "Edited after review");

  await resume.click();
  await live();
  const queued = JSON.stringify(fixture.exchanges[1].messages);
  assert.match(queued, /Queued question/);
  assert.doesNotMatch(queued, /violet|Edited after review/);
  await stop.click();
  await page.locator("article").last().getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "");
  assert.ok(await chip.isVisible());

  await prompt.fill("Use my reviewed instructions");
  await prompt.press("Enter");
  await live();
  const manual = JSON.stringify(fixture.exchanges[2].messages);
  assert.ok(manual.includes(JSON.stringify(reviewed).slice(1, -1)));
  assert.doesNotMatch(manual, /Edited after review/);
  assert.ok(await chip.isHidden());
  fixture.finish(" reviewed");
  await page.getByText("Hello reviewed", { exact: true }).waitFor();
  await desktop.close(true);
});
