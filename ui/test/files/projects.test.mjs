import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("group project drafts and reopen the selected chat", { skip: process.platform !== "win32", timeout: 50000 }, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "local", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  await mkdir(join(profile, "state"));
  const state = join(profile, "state", "drafts.json");
  const items = Array.from({ length: 14 }, (_, index) => ({
    text: "Older chat " + (index + 1), model: "", project: project.id,
  }));
  await writeFile(state, JSON.stringify(savedState({ items, selected: null, projects: [project] })));
  const first = await launch();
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
  await page.reload();
  await create.waitFor({ state: "attached" });
  assert.equal(await page.locator("#project-name").innerText(), "Runvil");
  assert.equal(await editor.inputValue(), "");
  await editor.click();
  await editor.press("Control+n");
  await page.reload();
  await create.waitFor({ state: "attached" });
  assert.equal(await page.locator("#project-name").textContent(), "");
  await create.click();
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
  const second = await launch();
  const group = second.page.getByRole("group", { name: "Runvil", exact: true });
  const pinned = second.page.getByRole("list", { name: "Pinned chats" });
  await pinned.getByText("Teachpad").click({ button: "right" });
  await second.page.getByRole("menuitem", { name: "Unpin" }).press("Enter");
  assert.ok(await pinned.isHidden());
  await group.getByText("Teachpad").waitFor();
  assert.equal(await group.locator("[aria-current]").textContent(), "runvil-assistant");
  await checkTimeline(second.page, fixture, project);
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
  for (const { messages } of fixture.exchanges) checkWorkspace(messages, true);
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
  checkWorkspace(fixture.exchanges.at(-1).messages, false);
  fixture.finish(" again", undefined, "length");
  await answer.getByText("Hello again", { exact: true }).waitFor();
  const incomplete = second.page.locator("article").last().getByText(/Worked for .*Incomplete/);
  await incomplete.waitFor();
  assert.match(await incomplete.getAttribute("title"), /included in follow-ups/);
  assert.match(await incomplete.getAttribute("aria-description"), /ask for a smaller continuation/);
  await second.page.locator("#prompt").fill("Continue please");
  await second.page.locator("#prompt").press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const followup = fixture.exchanges.at(-1).messages;
  checkWorkspace(followup, false);
  assert.deepEqual(followup.slice(-4).map(m => m.role), ["user", "assistant", "user", "user"]);
  assert.equal(followup.filter(m => JSON.stringify(m.content).includes("Continue without a folder")).length, 1);
  assert.equal(followup.filter(m => JSON.stringify(m.content).includes("Hello again")).length, 1);
  assert.match(JSON.stringify(followup.at(-1)), /Continue please/);
  fixture.finish(" continued");
  await answer.getByText("Hello continued", { exact: true }).waitFor();
  await recents.getByText("Teachpad").click();
  assert.equal(await second.page.locator("#prompt").inputValue(), "Teachpad");
  assert.ok(await second.page.locator("#project-name").isHidden());
  await second.page.keyboard.press("Control+n");
  assert.ok(await second.page.locator("#project-name").isHidden());
  await second.close(true);
  const after = JSON.parse(await readFile(state, "utf8"));
  assert.equal(after.projects, undefined);
  assert.equal(after.items.find(item => item.text === "Teachpad").project, null);
  const third = await launch();
  assert.equal(await third.page.locator("#projects .project").count(), 0);
  await third.page.locator("#chats").getByText("Teachpad").click();
  assert.equal(await third.page.locator("#prompt").inputValue(), "Teachpad");
  await third.close(true);
});

function checkWorkspace(messages, connected) {
  const history = messages.map(message => message.content).join("\n\n");
  assert.equal(history.match(/Workspace for this turn\./g)?.length, 1);
  const workspace = messages.find(message => message.role === "user"
    && message.content.startsWith("Workspace for this turn."));
  assert.ok(workspace, "Workspace context is a separate user message");
  const [text] = workspace.content.split("\n\n");
  if (connected) {
    assert.match(text, /^Workspace for this turn\. Project files under \/project are read-only\./);
  } else {
    assert.match(text, /^Workspace for this turn\. No project is connected\./);
    assert.doesNotMatch(history, /Project files under \/project\//);
  }
  assert.match(text, /Temporary files start empty\./);
  assert.match(text, /Temporary files from earlier turns have expired\. Plugins may request permission for their operations\./);
  assert.doesNotMatch(text, /Runvil|[A-Za-z]:[\\/]|Read at \/project uses the attachment/);
}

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
    const firstMenu = document.querySelector("#sidebar-menu");
    const secondMenu = document.querySelector("#sections-menu");
    const first = firstMenu.getBoundingClientRect();
    const second = secondMenu.getBoundingClientRect();
    const bottom = button.getBoundingClientRect().bottom;
    // Entry motion translates the surfaces without changing their anchor positions.
    return first.left >= 0 && second.left >= first.right - 1 && second.right <= innerWidth
      && Math.abs(parseFloat(getComputedStyle(firstMenu).top) - bottom) < 1
      && Math.abs(parseFloat(getComputedStyle(secondMenu).top) - bottom) < 1;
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
  await page.getByRole("option", { name: "Older chat 1 Runvil", exact: true }).click();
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

async function checkTimeline(page, fixture, project) {
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  await writeFile(join(project.path, "sample.txt"), "first line");
  fixture.announce("I’ll inspect a sample file and check the result.", { path: "/project/sample.txt" });
  await page.locator("#prompt").press("Enter");
  const row = page.locator("article").last();
  const allow = row.getByRole("button", { name: "Allow once" });
  await allow.waitFor();
  fixture.announce("I’ll use `Read` to verify its contents again.", { path: "/project/sample.txt" });
  await allow.click();
  await row.getByRole("heading", { name: "Allow Read?" }).waitFor();
  fixture.pause();
  await allow.click();
  const thinking = row.locator("p.activity.thinking");
  await thinking.waitFor();
  const timeline = row.locator(".history");
  const events = timeline.locator(":scope > .progress-message, :scope > details > summary");
  assert.deepEqual(await events.allTextContents(), [
    "I’ll inspect a sample file and check the result.", "Read",
    "I’ll use Read to verify its contents again.", "Read",
  ]);
  assert.equal(await timeline.locator(".progress-message code").textContent(), "Read");
  await row.locator(".tool-group > summary").last().click();
  await row.getByText("Completed · Read", { exact: true }).last().click();
  await row.locator(".shell-result").last().getByText(/first line/).waitFor();
  for (let i = 0; i < 150 && fixture.exchanges.length < 3; i++) await delay(30);
  assert.equal(fixture.exchanges.length, 3);
  fixture.finish("The first line matches.");
  const worked = row.getByText(/Worked for/);
  await worked.waitFor();
  assert.equal(await row.locator(".thinking").count(), 0);
  assert.ok(await row.locator(".shell-result").last().isVisible());
  assert.equal(await row.locator(".answer").textContent(), "The first line matches.");
  await worked.click();
  assert.ok(await timeline.getByText("Completed · Read", { exact: true }).last().isHidden());
  await worked.press("Enter");
  assert.ok(await row.locator(".shell-result").last().isVisible());
}

async function checkProjectRead(page, fixture, project, profile) {
  const text = "other line\napproved content\nlast line";
  await writeFile(join(project.path, "note.txt"), text);
  await writeFile(join(project.path, "skip.txt"), "not shared");
  fixture.requestCommands(
    { path: "/project/note.txt", offset: 2, limit: 1 },
    { path: "/project/skip.txt" },
  );
  const prompt = page.locator("#prompt");
  await prompt.fill("Check line two in note.txt");
  await prompt.press("Enter");
  const row = page.locator("article").last();
  const card = page.getByRole("region", { name: "Permission requested · Read" });
  await card.getByText("/project/note.txt", { exact: true }).waitFor();
  await card.getByText("First output line", { exact: true }).waitFor();
  await card.getByText("2", { exact: true }).waitFor();
  await page.locator("#projects").getByText("Teachpad", { exact: true }).click();
  assert.equal(await prompt.inputValue(), "Teachpad");
  const waiting = page.getByRole("button").and(page.getByTitle("Permission requested · Read (Ctrl+Alt+A)"));
  assert.equal(await waiting.textContent(), "runvil-assistant");
  await page.keyboard.press("Control+Alt+a");
  await card.waitFor();
  assert.ok(await card.evaluate(node => node === document.activeElement));
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /approved content|not shared/);
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("/project/skip.txt", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const sent = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(sent.at(-2)), /approved content/);
  assert.match(JSON.stringify(sent.at(-1)), /denied|declined/i);
  assert.doesNotMatch(JSON.stringify(sent), /other line|last line|not shared/);
  assert.ok(!JSON.stringify(sent).includes(profile.split("\\").at(-1)));
  fixture.finish(" from the approved line.");
  await row.getByText(/Worked for/).click();
  await row.locator(".tool-group > summary").click();
  await row.getByText("Completed · Read", { exact: true }).click();
  await row.locator(".shell-result").getByText(/approved content/).waitFor();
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
  const card = page.getByRole("region", { name: "Permission requested · ListDir" });
  await card.getByText("/project", { exact: true }).waitFor();
  await card.getByText("*.txt", { exact: true }).waitFor();
  const offered = fixture.exchanges.at(-1).tools.map(t => t.function.name);
  for (const name of ["Read", "ListDir", "Glob", "Grep"]) assert.ok(offered.includes(name));
  assert.ok(!offered.includes("Shell"));
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("/project/src", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  const row = page.locator("article").last();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(messages.at(-2)), /example\.rs/);
  assert.doesNotMatch(JSON.stringify(messages.at(-2)), /private program text|internal|\.git|note\.txt|skip\.txt/);
  assert.match(JSON.stringify(messages.at(-1)), /denied|declined/i);
  fixture.finish(" from the directory.");
  await row.getByText(/Worked for/).click();
  await row.locator(".tool-group > summary").click();
  await row.getByText("Completed · ListDir", { exact: true }).click();
  await row.locator(".shell-result").getByText(/example\.rs/).waitFor();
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
  const card = page.getByRole("region", { name: "Permission requested · Glob" });
  await card.getByText("*.rs", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("*.md", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  const row = page.locator("article").last();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(messages.at(-2)), /\/project\/src\/example\.rs/);
  assert.doesNotMatch(JSON.stringify(messages.at(-2)), /outside|private|notes|\.git/);
  assert.match(JSON.stringify(messages.at(-1)), /denied|declined/i);
  fixture.finish(" from the file search.");
  await row.getByText(/Worked for/).click();
  await row.locator(".tool-group > summary").click();
  await row.getByText("Completed · Glob", { exact: true }).click();
  await row.locator(".shell-result").getByText("/project/src/example.rs", { exact: true }).waitFor();
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Copy as Markdown", exact: true }).click();
  await page.getByText("Copied conversation as Markdown", { exact: true }).waitFor();
  const copied = await page.evaluate(() => window.copied);
  assert.ok(copied.includes("- `Glob` `/project/src`"));
  assert.ok(copied.includes("- Declined `Glob` `/project`"));
}

async function checkMessageNavigation(page) {
  // Leave enough space beside the transcript for the message rail.
  await page.setViewportSize({ width: 1400, height: 758 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const rail = page.getByRole("navigation", { name: "User messages" });
  const second = rail.getByRole("button", { name: "Jump to user message 2" });
  const first = rail.getByRole("button", { name: "Jump to user message 1" });
  const preview = rail.getByRole("group", { name: "Message preview" });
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
  await page.setViewportSize({ width: 1400, height: 758 });
  await rail.waitFor();
  await second.hover();
  await preview.waitFor();
  await page.locator("#projects").getByText("Teachpad", { exact: true }).click();
  assert.ok(await rail.isHidden());
  await page.locator("#projects").getByText("runvil-assistant", { exact: true }).click();
  await rail.waitFor();
  assert.ok(await preview.isHidden());
  assert.equal(await prompt.inputValue(), "Preserve this unsent follow-up");
  await page.setViewportSize({ width: 1121, height: 758 });
}

async function checkGrep(page, fixture, project) {
  await writeFile(join(project.path, "src", "lib.rs"), "hidden line\npub fn render() {}\nother line");
  await writeFile(join(project.path, "src", "notes.md"), "render private note");
  fixture.requestCommands(
    { path: "/project/src", pattern: "RENDER", "-i": true, glob: "*.rs" },
    { path: "/project", pattern: "other" },
  );
  await page.locator("#prompt").fill("Find render in Rust sources");
  await page.locator("#prompt").press("Enter");
  const card = page.getByRole("region", { name: "Permission requested · Grep" });
  await card.getByText("RENDER", { exact: true }).waitFor();
  await card.getByText("*.rs", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("other", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  const row = page.locator("article").last();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(messages.at(-2)), /2:pub fn render/);
  assert.doesNotMatch(JSON.stringify(messages.slice(-2)), /private note|hidden line|other line/);
  assert.match(JSON.stringify(messages.at(-1)), /denied|declined/i);
  fixture.finish(" from the search.");
  await row.getByText(/Worked for/).click();
  await row.locator(".tool-group > summary").click();
  await row.getByText("Completed · Grep", { exact: true }).click();
  await row.locator(".shell-result").getByText(/2:pub fn render/).waitFor();
}
