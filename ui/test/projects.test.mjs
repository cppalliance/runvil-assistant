import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chooseModel, session } from "./desktop.mjs";

test("group project drafts and reopen the selected chat", { skip: process.platform !== "win32", timeout: 50000 }, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "local", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  await mkdir(join(profile, "state"));
  const state = join(profile, "state", "drafts.json");
  const items = Array.from({ length: 14 }, (_, index) => ({
    text: "Older chat " + (index + 1), model: "", project: project.id,
  }));
  await writeFile(state, JSON.stringify({ items, selected: null, projects: [project] }));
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
  assert.match(await incomplete.getAttribute("aria-description"), /ask the model to continue/);
  await second.page.locator("#prompt").fill("Continue please");
  await second.page.locator("#prompt").press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const followup = fixture.exchanges.at(-1).messages;
  checkWorkspace(followup, false);
  assert.deepEqual(followup.slice(-3).map(m => m.role), ["user", "assistant", "user"]);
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
  const history = JSON.stringify(messages);
  assert.equal(history.match(/Workspace for this turn\./g)?.length, 1);
  const [text] = messages.findLast(m => m.role === "user").content.split("\n\n");
  if (connected) {
    assert.match(text, /^Workspace for this turn\. Project files under \/project\/ are read-only\./);
    assert.match(text, /Mentioning a filename never grants access\./);
  } else {
    assert.match(text, /^Workspace for this turn\. No project is connected\./);
    assert.doesNotMatch(history, /Project files under \/project\//);
  }
  assert.match(text, /Shell uses fresh temporary files and has no project access\. It starts empty\./);
  assert.match(text, /Temporary files from earlier turns have expired\. Each tool call needs approval\./);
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
  await chooseModel(page);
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
  const thinking = row.locator("p.activity.thinking");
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
  const docs = join(project.path, "docs");
  await mkdir(join(docs, ".git"), { recursive: true });
  await writeFile(join(docs, ".git", "config"), "hidden repository settings");
  await writeFile(join(docs, "notes.txt"), "unapproved junction contents");
  await symlink(docs, join(project.path, "alias"), "junction");
  const unavailable = ["/project/linked/other.txt", "/project/alias/notes.txt", "/project/docs"];
  fixture.requestCommands(
    { path: "/project/docs/.git/config" },
    ...unavailable.map(path => ({ path })),
    { path: "/project/note.txt", offset: 2, limit: 1 },
    { path: "/project/skip.txt" },
    "cat /project/note.txt",
  );
  const prompt = page.locator("#prompt");
  await prompt.fill("Check line two in note.txt");
  await prompt.press("Enter");
  const row = page.locator("article").last();
  await row.getByText("Tool request blocked", { exact: true }).waitFor();
  const card = page.getByRole("region", { name: "File read approval" });
  for (const path of unavailable) {
    await card.getByText(path, { exact: true }).waitFor();
    await card.getByRole("button", { name: "Allow once" }).click();
  }
  await card.getByText("/project/note.txt", { exact: true }).waitFor();
  await card.getByText(/Project Runvil · Read-only · Offset 2 · Limit 1/).waitFor();
  await card.getByText(/result will be sent to the model/).waitFor();
  const other = page.locator("#projects").getByText("Teachpad", { exact: true });
  await other.click();
  assert.equal(await prompt.inputValue(), "Teachpad");
  const waiting = page.getByRole("button").and(page.getByTitle("File read approval (Ctrl+Alt+A)"));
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
  await page.getByRole("button").and(page.getByTitle("Command approval (Ctrl+Alt+A)")).waitFor();
  await shell.getByRole("button", { name: "Allow once" }).click();
  await row.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const sent = fixture.exchanges.at(-1).messages;
  assert.equal(sent.at(-7).role, "tool");
  assert.match(JSON.stringify(sent.at(-7)), /Project reads exclude \.git metadata/);
  for (const reply of sent.slice(-6, -3)) {
    assert.equal(reply.role, "tool");
    assert.match(JSON.stringify(reply), /The requested project path is unavailable\. Check the path and try again\./);
  }
  assert.doesNotMatch(JSON.stringify(sent), /outside file|unapproved junction contents|hidden repository settings/);
  assert.match(JSON.stringify(sent.at(-3)), /approved content/);
  assert.match(JSON.stringify(sent.at(-2)), /declined/);
  assert.doesNotMatch(JSON.stringify(sent.at(-1)), /approved content/);
  assert.doesNotMatch(JSON.stringify(sent), /other line|last line|not shared/);
  assert.ok(!JSON.stringify(sent).includes(profile.split("\\").at(-1)));
  fixture.finish(" from the approved line.");
  await row.getByText(/Worked for/).click();
  for (const path of unavailable) await row.getByText("Read failed · " + path, { exact: true }).waitFor();
  await row.getByText("Read a file", { exact: true }).click();
  await row.getByText("Read · /project/note.txt", { exact: true }).press("Enter");
  await row.locator(".output").getByText("approved content").waitFor();
  assert.equal(await readFile(join(project.path, "note.txt"), "utf8"), text);
}

async function checkListing(page, fixture, project) {
  await mkdir(join(project.path, "src"));
  await mkdir(join(project.path, ".git"));
  await writeFile(join(project.path, "src", "example.rs"), "private program text");
  await writeFile(join(project.path, ".git", "internal"), "private metadata");
  fixture.requestCommands(
    { target_directory: "/project/", ignore_globs: ["*.txt"] },
    { target_directory: "/project/src" },
  );
  await page.locator("#prompt").fill("What source files are here?");
  await page.locator("#prompt").press("Enter");
  const card = page.getByRole("region", { name: "Directory listing approval" });
  await card.getByText("/project", { exact: true }).waitFor();
  await card.getByText('Project Runvil · Include subfolders · Exclude ["*.txt"]').waitFor();
  await card.getByText(/File and folder names will be sent to the model/).waitFor();
  const offered = fixture.exchanges.at(-1).tools.map(t => t.function.name);
  assert.deepEqual(offered, ["Shell", "Read", "ListDir", "Glob", "Grep", "SearchProjectFile"]);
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
  assert.equal(await row.locator("button.file-reference").count(), 0);
}

async function checkGlob(page, fixture, project) {
  await writeFile(join(project.path, "outside.rs"), "outside program");
  await writeFile(join(project.path, "src", "notes.md"), "other private text");
  fixture.requestCommands(
    { target_directory: "/project/src/", glob_pattern: "*.rs" },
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
  const summary = row.getByText("Glob · *.rs in /project/src", { exact: true });
  await summary.click();
  assert.equal(await summary.getAttribute("title"), "Glob · *.rs in /project/src");
  await row.getByText("Declined · *.md in /project", { exact: true }).waitFor();
  await row.locator(".output").getByText("/project/src/example.rs", { exact: true }).waitFor();
  assert.equal(await row.locator("button.file-reference").count(), 0);

  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Copy as Markdown", exact: true }).click();
  await page.getByText("Copied conversation as Markdown", { exact: true }).waitFor();
  const copied = await page.evaluate(() => window.copied);
  assert.ok(copied.includes("- Glob `*.rs` in `/project/src`"));
  assert.ok(copied.includes("- Declined Glob `*.md` in `/project`"));
}

async function checkMessageNavigation(page) {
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
  await row.getByText("Grep · RENDER in /project/src", { exact: true }).click();
  await row.getByText(/glob="\*\.rs"/).waitFor();
  await row.locator(".output").getByText(/2:pub fn render/).waitFor();
  await row.getByText("Grep failed · private in /project/src/back", { exact: true }).click();
  await row.locator(".output").getByText("The requested project path is unavailable. Check the path and try again.").waitFor();
}
