import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("a selection from Files can start an empty project draft without sending it", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Runvil");
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "docs", "guide.txt"), "Private prefix\nChosen line\nPrivate tail");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }], items: [], selected: null,
  })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.getByRole("button", { name: "Start new chat in Runvil" }).click();
  const chats = page.locator("#chats-demo .chat");
  assert.equal(await chats.count(), 0);

  // Choosing a model or typing first would already create the draft.
  await page.setViewportSize({ width: 390, height: 758 });
  await page.locator("#toggle-panel").click();
  const panel = page.locator("#file-viewer");
  await panel.getByRole("textbox", { name: "Filter files" }).fill("docs/guide");
  await panel.getByRole("treeitem", { name: "docs/guide.txt", exact: true }).click();
  const source = panel.locator("#file-source");
  await source.waitFor();
  await source.focus();
  await source.evaluate(pre => {
    const line = "Chosen line";
    const start = pre.textContent.indexOf(line);
    window.getSelection().setBaseAndExtent(pre.firstChild, start, pre.firstChild, start + line.length);
  });
  const add = page.locator("#add-quote");
  await add.waitFor();
  assert.equal(await add.getAttribute("aria-keyshortcuts"), "Control+1");
  const key = { key: "1", code: "Digit1", ctrlKey: true, bubbles: true };
  await source.dispatchEvent("keydown", { ...key, repeat: true });
  await source.dispatchEvent("keydown", { ...key, shiftKey: true });
  await page.locator("#prompt").dispatchEvent("keydown", key);
  assert.ok(await add.isVisible());
  await page.keyboard.press("Control+1");
  const note = panel.getByRole("textbox", { name: "Note", exact: true });
  await note.fill("é".repeat(33000));
  await note.press("Enter");
  assert.ok(await note.evaluate(el => el.validity.customError));
  assert.equal(await chats.count(), 0);
  await note.fill("Explain this");
  await source.click({ position: { x: 8, y: 8 } });
  await page.waitForFunction(() => document.activeElement === document.querySelector("#file-note textarea"));
  assert.equal(await note.inputValue(), "Explain this");
  assert.equal(await chats.count(), 0);
  await note.press("Enter");
  await panel.waitFor({ state: "hidden" });
  const prompt = page.locator("#prompt");
  assert.ok(await prompt.evaluate(el => document.activeElement === el));
  assert.equal(await prompt.inputValue(), "");
  assert.equal(await chats.count(), 1);
  assert.ok(await page.locator("#send").isDisabled());
  assert.equal(fixture.exchanges.length, 0);
  const chip = page.locator("#quotes");
  await chip.getByText("1 selection").click();
  assert.equal(await chip.locator(".quote-preview span").textContent(),
    "“/project/docs/guide.txt · Line 2\nChosen line\n\nExplain this”");
  await page.keyboard.press("Escape");

  await chooseModel(page);
  await prompt.fill("What does it mean?");
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  const sent = JSON.stringify(fixture.exchanges[0].messages);
  assert.match(sent, /What does it mean\?.*Selected text:.*\/project\/docs\/guide.txt · Line 2.*Chosen line.*Explain this/);
  assert.equal(sent.split("Chosen line").length, 2);
  assert.doesNotMatch(sent, /Private prefix|Private tail|Attached file:/);
  fixture.finish(" there");
  const reply = page.locator(".answer").getByText("Hello there", { exact: true });
  await reply.click();
  await reply.selectText();
  await add.waitFor();
  await page.keyboard.press("Control+1");
  await chip.getByText("1 selection").click();
  assert.equal(await chip.locator(".quote-preview span").textContent(), "“Hello there”");
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});

test("file quotes retain exact project paths across same-name tabs, failed reads and attachment previews", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project");
  for (const folder of ["docs", "other"]) await mkdir(join(root, folder), { recursive: true });
  await writeFile(join(root, "docs", "guide.md"), "# Guide\n\nFirst passage\n");
  await writeFile(join(root, "other", "guide.md"), "# Guide\n\nSecond passage\n");
  await writeFile(join(root, "late.txt"), "Delayed private text");
  await writeFile(join(root, "broken.txt"), Buffer.from([0, 255]));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(root) }],
    items: [{ project: "demo", text: "Keep draft", model: "" }], selected: 0,
  })));
  const desktop = await launch(), { page } = desktop;
  let capture;
  const held = new Promise(resolve => { capture = resolve; });
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "filePreview" && event.content?.text === "Delayed private text") capture(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 });
  // The seeded project draft must load before attaching creates any new draft.
  await page.waitForFunction(() => document.querySelector("#prompt").value === "Keep draft");
  await page.locator("#project-name").getByText("Project", { exact: true }).waitFor();
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source"), preview = panel.locator("#file-preview");
  const note = panel.getByRole("textbox", { name: "Note", exact: true });
  const chip = page.locator("#quotes"), add = page.locator("#add-quote");
  await page.locator("#source").setInputFiles({ name: "guide.md", mimeType: "text/plain", buffer: Buffer.from("# Local\n\nAttachment passage") });
  await page.locator("#toggle-panel").click();
  async function open(path) {
    await panel.getByRole("textbox", { name: "Filter files" }).fill(path);
    await panel.getByRole("treeitem", { name: path, exact: true }).click();
  }
  const expected = [];
  async function quote(pane, text, label) {
    await pane.getByText(text, { exact: pane === preview }).waitFor();
    await pane.click({ position: { x: 10, y: 10 } });
    await pane.evaluate((element, text) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const index = node.data.indexOf(text);
        if (index < 0) continue;
        window.getSelection().setBaseAndExtent(node, index, node, index + text.length); return;
      }
      throw Error("Passage missing");
    }, text);
    await add.click(); await note.press("Enter");
    expected.push("“" + label + "\n" + text + "”");
    await chip.getByRole("button", { name: /selection/ }).click();
    assert.deepEqual(await chip.locator(".quote-preview span").allTextContents(), expected);
    await page.keyboard.press("Escape");
  }
  await open("docs/guide.md");
  await quote(preview, "First passage", "/project/docs/guide.md");
  await open("other/guide.md");
  await panel.locator("#file-options").click(); await panel.locator("#rich-preview").click();
  await quote(source, "Second passage", "/project/other/guide.md · Line 3");
  await open("broken.txt");
  await panel.locator("#file-loading").filter({ hasText: /readable|UTF-8|text|preview/i }).waitFor();
  assert.ok(await source.isHidden()); assert.ok(await preview.isHidden()); assert.ok(await add.isHidden());
  await open("late.txt"); const release = await held;
  assert.ok(await source.isHidden()); assert.ok(await preview.isHidden());
  await open("docs/guide.md"); await source.getByText(/First passage/).waitFor();
  release();
  // The later response cannot replace the accepted source or its path.
  await quote(source, "First passage", "/project/docs/guide.md · Line 3");
  await page.getByRole("button", { name: "Open file guide.md", exact: true }).click();
  await quote(source, "Attachment passage", "guide.md · Line 3");
  assert.equal(await page.locator("#prompt").inputValue(), "Keep draft");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
