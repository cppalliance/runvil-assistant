import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "./desktop.mjs";

test("review distinct project paths and open the exact file behind an escaped Read label", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { id: "demo", name: "Runvil", path: toNamespacedPath(join(profile, "Runvil")) };
  const name = "no\u200btes.txt", path = "/project/" + name;
  const label = '"/project/no\\u200btes.txt"';
  const folder = "/project/Team  Notes", scope = '"/project/Team\\u0020\\u0020Notes"';
  await mkdir(project.path);
  await writeFile(join(project.path, "notes.txt"), "unapproved sibling");
  await writeFile(join(project.path, name), "reviewed text");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    projects: [project], selected: 0,
    items: [{ project: project.id, model: "openrouter/vendor/fixture", text: "Check the notes" }],
  }));
  const desktop = await launch();
  const { page } = desktop;
  fixture.requestCommands(
    { path: "/project/notes.txt" },
    { path: folder, pattern: "needle" },
    { target_directory: folder, glob_pattern: "*.rs" },
    { target_directory: folder, ignore_globs: ["x\\u200b", "x\u200b", "x\u{e0061}"] },
    { mcpTool: "SearchProjectFile", args: { path, query: "topic" } },
    { path },
  );
  const log = page.getByRole("log");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  for (const [role, target, detail] of [
    ["File read", "/project/notes.txt", "Read-only"],
    ["Content search", "needle", scope],
    ["File search", "*.rs", scope],
    ["Directory listing", scope, 'Exclude ["x\\\\u200b","x\\u200b","x\\udb40\\udc61"]'],
    ["Passage search", "topic", label],
    ["File read", label, "Read-only"],
  ]) {
    const card = page.getByRole("region", { name: role + " approval", exact: true });
    assert.equal(await card.locator("pre code").textContent(), target);
    assert.ok((await card.locator("p").innerText()).includes(detail));
    assert.doesNotMatch(await log.textContent(), /unapproved sibling|reviewed text/);
    await card.getByRole("button", { name: target === label ? "Allow once" : "Deny", exact: true }).click();
  }
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const replies = fixture.exchanges.at(-1).messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 6);
  for (const reply of replies.slice(0, -1)) assert.match(reply.content, /declined/);
  assert.equal(replies.at(-1).content, "reviewed text");
  fixture.finish(" checked");
  await log.getByText(/^Worked for /).click();
  await log.getByText("Declined · needle in " + scope, { exact: true }).waitFor();
  await log.getByText("Declined · *.rs in " + scope, { exact: true }).waitFor();
  const passage = log.getByText("Declined · topic", { exact: true });
  await passage.click();
  assert.ok((await passage.locator("..").locator("p").innerText()).includes(label));
  await log.getByText("Read a file", { exact: true }).click();
  const link = log.getByRole("link", { name: label, exact: true });
  assert.equal(await link.getAttribute("title"), label);
  await writeFile(join(project.path, name), "new local text");
  await link.click();
  const source = page.locator("#file-source");
  await source.waitFor();
  assert.equal(await source.textContent(), "new local text");
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});

test("Shell shows repeated spaces and invisible characters in working directories and file copies", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const name = "no\u200btes.txt";
  await page.locator("#source").setInputFiles({
    name, mimeType: "text/plain", buffer: Buffer.from("private line\n" + "x".repeat(65536)),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  const args = { command: "pwd", working_directory: "/Team  Notes" };
  fixture.requestCommands(args);
  await page.locator("#prompt").fill("Check the working directory");
  await page.locator("#prompt").press("Enter");
  const card = page.getByRole("region", { name: "Command approval" });
  const detail = 'Working directory "/Team\\u0020\\u0020Notes" · Time limit 30 s';
  assert.equal(await card.locator("pre code").textContent(), args.command);
  const note = await card.locator("p").innerText();
  assert.ok(note.includes(detail));
  assert.ok(note.includes('File copy "/no\\u200btes.txt"'));
  await card.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const { messages } = fixture.exchanges.at(-1);
  assert.deepEqual(JSON.parse(messages.at(-2).tool_calls[0].function.arguments), args);
  assert.match(messages.at(-1).content, /declined this command/);
  assert.ok(JSON.stringify(messages).includes("/" + name));
  assert.doesNotMatch(JSON.stringify(messages), /private line/);
  fixture.finish(" checked");
  await page.getByText(/^Worked for /).click();
  await page.getByText("Declined pwd", { exact: true }).click();
  await page.getByText(detail, { exact: true }).waitFor();
  await desktop.close(true);
});
