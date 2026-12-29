import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "./desktop.mjs";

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
    "“guide.txt · Line 2\nChosen line\n\nExplain this”");
  await page.keyboard.press("Escape");

  await chooseModel(page);
  await prompt.fill("What does it mean?");
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  const sent = JSON.stringify(fixture.exchanges[0].messages);
  assert.match(sent, /What does it mean\?.*Selected text:.*guide.txt · Line 2.*Chosen line.*Explain this/);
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
