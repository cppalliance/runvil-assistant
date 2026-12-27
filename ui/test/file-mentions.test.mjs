import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

test("mention a project file locally, cancel old matches and approve a separate read", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Runvil");
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, ".git"));
  await mkdir(join(profile, "Outside"));
  await symlink(join(profile, "Outside"), join(root, "other"), "junction");
  await writeFile(join(root, "main.rs"), "unselected contents");
  await writeFile(join(root, "src", "main.rs"), "approved contents");
  await writeFile(join(root, "src", "guide [A] (v2).txt"), "private notes");
  await writeFile(join(root, ".git", "main.rs"), "repository data");
  await writeFile(join(profile, "Outside", "main.rs"), "not in project");
  const projects = ["Runvil", "Unavailable"].map(name => ({ id: name, name, path: toNamespacedPath(join(profile, name)) }));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    items: [{ text: "Inspect please", project: "Runvil", model: "" }], selected: 0, projects,
  }));
  const desktop = await launch();
  const { page } = desktop;
  const requests = [];
  let late, capture;
  const received = new Promise(resolve => { capture = resolve; });
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let blocked;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "findFiles" || command.kind === "cancelFindFiles") requests.push(command);
      if (command.query === "src/guide") blocked = command.id;
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "fileMatches" && event.id === blocked) {
        late = () => client.send(frame);
        capture();
      } else client.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#project-name").getByText("Runvil").waitFor();
  const prompt = page.locator("#prompt");
  const files = page.getByRole("listbox", { name: "Files" });
  const options = files.getByRole("option");
  const selected = files.getByRole("option", { selected: true });
  await chooseModel(page);
  await prompt.click();
  await prompt.fill("someone@example.org");
  assert.ok(await files.isHidden());
  await prompt.fill("Inspect @");
  await files.getByText("Type to search for files").waitFor();
  assert.equal(requests.length, 0);
  await prompt.fill("Inspect @nothing");
  await files.getByText("No results").waitFor();
  await prompt.press("Enter");
  assert.equal(fixture.exchanges.length, 0);
  await prompt.press("Escape");
  await files.waitFor({ state: "hidden" });
  await prompt.fill("Inspect @src/guide");
  await files.getByText("Searching files…").waitFor();
  await received;
  await prompt.fill("Inspect @main");
  await selected.waitFor();
  assert.ok(requests.some(command => command.kind === "cancelFindFiles"));
  late();
  await prompt.press("ArrowDown");
  assert.equal(await selected.getAttribute("title"), "src/main.rs");
  assert.equal(await options.count(), 2);
  await prompt.press("ArrowLeft");
  await files.waitFor({ state: "hidden" });
  await prompt.fill("Inspect please");
  await prompt.evaluate(node => node.setSelectionRange(8, 8));
  await page.keyboard.type("@main");
  await selected.waitFor();
  await prompt.press("ArrowUp");
  assert.equal(await selected.getAttribute("title"), "src/main.rs");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-mentions.png"), scale: "css" });
  }
  await prompt.press("Enter");
  await files.waitFor({ state: "hidden" });
  const draft = "Inspect [main.rs](/project/src/main.rs) please";
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(await prompt.evaluate(n => n.selectionStart), draft.indexOf("please"));
  assert.equal(await prompt.getAttribute("aria-controls"), null);
  assert.equal(fixture.exchanges.length, 0);

  await page.getByRole("button", { name: "Start new chat in Unavailable" }).click();
  await prompt.fill("Try @main");
  await files.getByText("Unable to search files").waitFor();
  await prompt.press("Escape");
  await page.keyboard.press("Control+n");
  await prompt.fill("Outside @main");
  assert.ok(await files.isHidden());
  await page.locator("nav .chat").filter({ hasText: draft }).click();
  assert.equal(await prompt.inputValue(), draft);
  fixture.requestCommands({ path: "/project/src/main.rs" });
  await prompt.press("Enter");
  const approval = page.getByRole("region", { name: "File read approval" });
  await approval.getByText("/project/src/main.rs", { exact: true }).waitFor();
  const initial = JSON.stringify(fixture.exchanges[0].messages);
  assert.ok(initial.includes(draft));
  assert.ok(!initial.includes(profile.split("\\").at(-1)));
  assert.doesNotMatch(initial, /contents|guide \[A\]|private notes|repository data|not in project/);
  const sent = page.locator(".user-message").first();
  const mention = sent.getByTitle("/project/src/main.rs");
  assert.equal(await sent.locator(".prompt-text").textContent(), "Inspect main.rs please");
  assert.equal(await mention.textContent(), "main.rs");
  const lookups = requests.length;
  await mention.hover();
  await mention.click();
  await mention.press("Enter");
  assert.equal(await mention.evaluate(node => getComputedStyle(node, "::after").content), '"/project/src/main.rs"');
  assert.equal(await sent.locator("a").count(), 0);
  assert.ok(await approval.isVisible());
  assert.equal(requests.length, lookups);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.copied = text; } }, configurable: true,
    });
  });
  await sent.getByRole("button", { name: "Copy message" }).click();
  await sent.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), draft);
  await prompt.fill("Follow up @guide");
  await selected.waitFor();
  await selected.click();
  const followUp = "Follow up [guide \\[A\\] (v2).txt](/project/src/guide [A] (v2\\).txt) ";
  assert.equal(await prompt.inputValue(), followUp);
  assert.equal(fixture.exchanges.length, 1);
  await approval.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const after = JSON.stringify(fixture.exchanges.at(-1).messages);
  assert.match(after, /approved contents/);
  assert.doesNotMatch(after, /unselected contents|guide \[A\]|private notes/);
  fixture.finish(" done");
  await page.getByText("Hello done").waitFor();
  await page.setViewportSize({ width: 390, height: 680 });
  const literal = "[different](/project/src/main.rs) [web](https://example.org)";
  const second = followUp + "[main.rs](/project/main.rs)\n" + literal;
  await prompt.fill(second);
  await prompt.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const sentAgain = page.locator(".prompt-text").last();
  assert.equal(await sentAgain.textContent(), "Follow up guide [A] (v2).txt main.rs\n" + literal);
  assert.equal(await sentAgain.getByTitle("/project/src/guide [A] (v2).txt").textContent(), "guide [A] (v2).txt");
  assert.equal(await sentAgain.getByTitle("/project/main.rs", { exact: true }).textContent(), "main.rs");
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /private notes|unselected contents/);
  fixture.finish(" again");
  await page.getByText("Hello again").waitFor();
  await prompt.press("ArrowUp");
  assert.equal(await prompt.inputValue(), second);
  await prompt.fill("Check @main");
  await selected.waitFor();
  const bounds = await files.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 391 && bounds.y > 0);
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await files.waitFor({ state: "hidden" });
  await desktop.close(true);
});
