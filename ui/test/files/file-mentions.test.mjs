import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("mention and preview project files locally, cancel old matches and approve a separate read", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Runvil");
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, ".git"));
  await mkdir(join(root, "src", ".GiT"));
  await writeFile(join(root, "src", ".GiT", "main.rs"), "hidden repository data");
  await mkdir(join(profile, "Outside"));
  await symlink(join(profile, "Outside"), join(root, "other"), "junction");
  await writeFile(join(root, "main.rs"), "unselected contents");
  await writeFile(join(root, "src", "main.rs"), "approved contents");
  await writeFile(join(root, "src", "guide [A] (v2).txt"), "private notes");
  await writeFile(join(root, "file1.txt"), "numbered filename");
  await writeFile(join(root, "v2.txt"), "versioned filename");
  await writeFile(join(root, ".git", "main.rs"), "repository data");
  await writeFile(join(profile, "Outside", "main.rs"), "not in project");
  const projects = ["Runvil", "Unavailable"].map(name => ({ id: name, name, path: toNamespacedPath(join(profile, name)) }));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Inspect please", project: "Runvil", model: "" }], selected: 0, projects,
  })));
  const desktop = await launch();
  const { page } = desktop;
  const requests = [];
  const previews = [];
  let late, capture;
  const received = new Promise(resolve => { capture = resolve; });
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let blocked;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "findFiles" || command.kind === "cancelFindFiles") requests.push(command);
      if (command.kind === "previewFile") previews.push(command.path);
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
  await prompt.fill("Inspect @/project/src/main.rs");
  await selected.waitFor();
  assert.equal(await selected.getAttribute("title"), "src/main.rs");
  assert.equal(await options.count(), 1);
  assert.deepEqual(previews, []);
  assert.equal(fixture.exchanges.length, 0);
  await prompt.fill("Inspect @nothing");
  await files.getByText("No results").waitFor();
  await prompt.press("Control+n");
  await prompt.press("Control+p");
  assert.equal(await prompt.inputValue(), "Inspect @nothing");
  assert.ok(await files.isVisible());
  assert.equal(await prompt.getAttribute("aria-activedescendant"), null);
  await prompt.press("Enter");
  assert.equal(fixture.exchanges.length, 0);
  await prompt.press("Escape");
  await files.waitFor({ state: "hidden" });
  for (const [prefix, digit, path] of [["file", "1", "file1.txt"], ["v", "2", "v2.txt"]]) {
    await prompt.fill("Inspect @" + prefix);
    await selected.waitFor();
    await prompt.press(digit);
    assert.equal(await prompt.inputValue(), "Inspect @" + prefix + digit);
    await selected.waitFor();
    assert.equal(await selected.getAttribute("title"), path);
    await prompt.press("Escape");
    await files.waitFor({ state: "hidden" });
    assert.equal(await prompt.inputValue(), "Inspect @" + prefix + digit);
  }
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
  await prompt.press("Control+n");
  assert.equal(await selected.getAttribute("title"), "main.rs");
  await prompt.press("Control+p");
  assert.equal(await selected.getAttribute("title"), "src/main.rs");
  const ignoredKeys = await prompt.evaluate(node => [
    { key: "n", ctrlKey: true, isComposing: true },
    { key: "n", ctrlKey: true, shiftKey: true },
    { key: "n", ctrlKey: true, altKey: true },
    { key: "n", ctrlKey: true, metaKey: true },
    { key: "ArrowDown", ctrlKey: true },
  ].map(init => node.dispatchEvent(new KeyboardEvent("keydown", { ...init, cancelable: true }))));
  assert.deepEqual(ignoredKeys, [true, true, true, true, true]);
  assert.equal(await selected.getAttribute("title"), "src/main.rs");
  assert.equal(await prompt.evaluate(node => node.dispatchEvent(new KeyboardEvent("keydown", {
    key: "n", ctrlKey: true, repeat: true, cancelable: true,
  }))), false);
  assert.equal(await selected.getAttribute("title"), "main.rs");
  assert.deepEqual(await prompt.evaluate(node => [
    document.activeElement === node, node.value, node.selectionStart, node.selectionEnd,
  ]), [true, "Inspect @main", 13, 13]);
  await prompt.press("ArrowLeft");
  await files.waitFor({ state: "hidden" });
  await prompt.fill("Inspect please");
  await prompt.evaluate(node => node.setSelectionRange(8, 8));
  await page.keyboard.type("@main");
  await selected.waitFor();
  await prompt.press("ArrowUp");
  assert.equal(await selected.getAttribute("title"), "src/main.rs");
  await prompt.press("Control+n");
  assert.equal(await selected.getAttribute("title"), "main.rs");
  await prompt.press("Control+p");
  assert.equal(await selected.getAttribute("title"), "src/main.rs");
  assert.deepEqual(await prompt.evaluate(node => [
    document.activeElement === node, node.value, node.selectionStart, node.selectionEnd,
  ]), [true, "Inspect @mainplease", 13, 13]);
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
  const projectChat = page.locator("nav .chat").filter({ hasText: draft });
  await projectChat.click();
  assert.equal(await prompt.inputValue(), draft);
  fixture.requestCommands({ path: "/project/src/main.rs" });
  await prompt.press("Enter");
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.getByText("/project/src/main.rs", { exact: true }).waitFor();
  const initial = JSON.stringify(fixture.exchanges[0].messages);
  assert.ok(initial.includes(draft));
  assert.ok(!initial.includes(profile.split("\\").at(-1)));
  assert.doesNotMatch(initial, /contents|guide \[A\]|private notes|repository data|not in project/);
  const sent = page.locator(".user-message").first();
  const mention = sent.getByTitle("/project/src/main.rs");
  const actions = page.getByRole("menu", { name: "File actions" });
  const open = actions.getByRole("menuitem", { name: "Open file" });
  const copy = actions.getByRole("menuitem", { name: "Copy path" });
  const focused = control => control.evaluate(node => document.activeElement === node);
  const source = page.locator("#file-source");
  const panel = page.locator("#file-viewer");
  const checkPreview = async (reference, text) => {
    await source.waitFor();
    assert.equal(await source.textContent(), text);
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.ok(await focused(reference));
  };
  assert.equal(await sent.locator(".prompt-text").textContent(), "Inspect main.rs please");
  assert.equal(await mention.textContent(), "main.rs");
  await prompt.fill("Follow up @guide");
  await selected.waitFor();
  await selected.click();
  const followUp = "Follow up [guide \\[A\\] (v2).txt](/project/src/guide [A] (v2\\).txt) ";
  assert.equal(await prompt.inputValue(), followUp);
  const lookups = requests.length;
  await mention.hover();
  await mention.press("ArrowRight");
  assert.equal(await mention.evaluate(node => getComputedStyle(node, "::after").content), '"/project/src/main.rs"');
  assert.equal(await sent.locator("a").count(), 0);
  assert.deepEqual(previews, []);
  await mention.click({ button: "right" });
  await open.waitFor();
  assert.ok(await focused(open));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-reference-menu.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  await actions.waitFor({ state: "hidden" });
  assert.ok(await focused(mention));
  await mention.press("Shift+F10");
  await open.waitFor();
  await page.locator("nav .chat").filter({ hasText: "Outside @main" }).click();
  assert.ok(await actions.isHidden());
  assert.equal(await prompt.inputValue(), "Outside @main");
  await projectChat.click();
  assert.deepEqual(previews, []);
  await mention.press("Shift+F10");
  await open.waitFor();
  assert.ok(await focused(open));
  await page.keyboard.press("Enter");
  // A side-by-side preview can stay open. An overlay must give the
  // waiting approval focus without closing the file or deciding for us.
  await source.waitFor();
  await source.press("Control+Alt+a");
  assert.ok(await focused(approval));
  assert.ok(await source.isVisible());
  await page.setViewportSize({ width: 390, height: 680 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  await source.press("Control+Alt+a");
  assert.ok(await panel.isHidden());
  assert.ok(await focused(approval));
  assert.equal(await prompt.inputValue(), followUp);
  assert.equal(fixture.exchanges.length, 1);
  await page.keyboard.press("Control+Alt+b");
  await checkPreview(mention, "approved contents");
  await page.setViewportSize({ width: 1121, height: 758 });
  assert.deepEqual(previews, ["/project/src/main.rs"]);
  assert.equal(await prompt.inputValue(), followUp);
  assert.ok(await approval.isVisible());
  assert.equal(requests.length, lookups);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(text) {
          if (window.blocked) throw Error("blocked");
          window.copied = text;
        },
      }, configurable: true,
    });
  });
  await mention.click({ button: "right" });
  await copy.click();
  await page.getByText("Copied path", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), "/project/src/main.rs");
  assert.equal(await prompt.inputValue(), followUp);
  assert.ok(await approval.isVisible());
  assert.deepEqual(previews, ["/project/src/main.rs"]);
  await sent.hover();
  await sent.getByRole("button", { name: "Copy message" }).click();
  await sent.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), draft);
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
  const guidePath = "/project/src/guide [A] (v2).txt";
  const guide = sentAgain.getByTitle(guidePath);
  assert.equal(await guide.textContent(), "guide [A] (v2).txt");
  assert.equal(await sentAgain.getByTitle("/project/main.rs", { exact: true }).textContent(), "main.rs");
  await page.evaluate(() => { window.blocked = true; });
  await guide.click({ button: "right" });
  await copy.click();
  await page.getByText("Copy failed", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), draft);
  await page.evaluate(() => { window.blocked = false; });
  await guide.press("Shift+F10");
  await open.waitFor();
  assert.ok(await focused(open));
  await page.keyboard.press("ArrowDown");
  assert.ok(await focused(copy));
  await page.keyboard.press("Enter");
  await page.getByText("Copied path", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), guidePath);
  assert.deepEqual(previews, ["/project/src/main.rs"]);
  await guide.press("Enter");
  await checkPreview(guide, "private notes");
  assert.deepEqual(previews, ["/project/src/main.rs", guidePath]);
  assert.ok(await approval.isHidden());
  assert.equal(fixture.exchanges.length, 3);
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
  await page.setViewportSize({ width: 1121, height: 758 });
  // A reference opens today's file, even when the sent message is older.
  await writeFile(join(root, "src", "main.rs"), "binary\0data");
  await mention.click();
  await panel.getByText("Only UTF-8 text, PNG, and JPEG files can be previewed.").waitFor();
  assert.equal(await source.textContent(), "");
  await panel.getByRole("textbox", { name: "Filter files" }).focus();
  await panel.getByRole("treeitem", { name: "src", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Collapse folder Runvil" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove project" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Remove Runvil?" });
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await mention.isDisabled());
  assert.ok(await guide.isDisabled());
  assert.equal(await prompt.inputValue(), "Check @main");
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});
