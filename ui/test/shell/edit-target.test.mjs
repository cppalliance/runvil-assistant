import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 55000 };
const focused = locator => locator.evaluate(node => document.activeElement === node);

test("Edit actions follow composer, file filter and Find selection while delayed paste cannot cross fields", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project");
  await mkdir(root);
  await writeFile(join(root, "alpha.txt"), "alpha content\nalpha again");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep my draft", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload();
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  const edit = page.getByRole("menu", { name: "Edit", exact: true });
  const open = async () => { await page.keyboard.press("Alt+e"); await edit.waitFor(); };
  const action = async name => { await open(); await edit.getByRole("menuitem", { name, exact: true }).click(); };
  const selection = field => field.evaluate(node => [node.selectionStart, node.selectionEnd]);
  await prompt.focus();
  await prompt.evaluate(node => node.setSelectionRange(5, 8));
  await action("Delete");
  assert.equal(await prompt.inputValue(), "Keep draft");
  assert.ok(await focused(prompt));
  await action("Undo");
  assert.equal(await prompt.inputValue(), "Keep my draft");
  await page.keyboard.press("Control+p");
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  await filter.fill("alpha");
  await panel.getByRole("treeitem", { name: "alpha.txt", exact: true }).click();
  const source = panel.locator("#file-source");
  await source.getByText("alpha content", { exact: false }).waitFor();
  await panel.getByRole("button", { name: "Enter full view", exact: true }).click();
  await filter.focus();
  await filter.evaluate(node => node.setSelectionRange(1, 4));
  await open();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("menu", { name: "View", exact: true }).waitFor();
  await page.keyboard.press("ArrowLeft"); await edit.waitFor();
  await page.keyboard.press("Escape"); await edit.waitFor({ state: "hidden" });
  assert.ok(await focused(filter));
  assert.deepEqual(await selection(filter), [1, 4]);
  await action("Select All");
  assert.deepEqual(await selection(filter), [0, 5]);
  await action("Delete");
  assert.equal(await filter.inputValue(), "");
  assert.equal(await source.textContent(), "alpha content\nalpha again");
  await action("Undo");
  assert.equal(await filter.inputValue(), "alpha");
  assert.equal(await prompt.inputValue(), "Keep my draft");

  await source.focus(); await page.keyboard.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in file", exact: true });
  await find.fill("alpha");
  await action("Select All"); await action("Delete");
  assert.equal(await find.inputValue(), "");
  assert.equal(await filter.inputValue(), "alpha");
  await action("Undo");
  assert.equal(await find.inputValue(), "alpha");
  await find.evaluate(node => { node.readOnly = true; node.select(); });
  await open();
  for (const name of ["Cut", "Paste", "Delete", "Undo", "Redo"]) {
    assert.ok(await edit.getByRole("menuitem", { name, exact: true }).isDisabled(), name);
  }
  assert.ok(await edit.getByRole("menuitem", { name: "Copy", exact: true }).isEnabled());
  assert.ok(await edit.getByRole("menuitem", { name: "Select All", exact: true }).isEnabled());
  await page.keyboard.press("Escape");
  await find.evaluate(node => { node.readOnly = false; });
  await source.focus();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await open();
  for (const name of ["Paste", "Delete", "Select All", "Undo", "Copy"]) {
    assert.ok(await edit.getByRole("menuitem", { name, exact: true }).isDisabled(), "No input target: " + name);
  }
  await page.keyboard.press("Escape");
  assert.ok(await focused(source));

  // Isolated clipboard failures leave the user's system clipboard untouched;
  // insertion and undo still use native browser edits.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { readText: () => new Promise((resolve, reject) => { window.editClipboard = { resolve, reject }; }) },
  }));
  const paste = async () => {
    await page.evaluate(() => { window.editClipboard = undefined; });
    await action("Paste");
    await page.waitForFunction(() => !!window.editClipboard);
  };
  await find.focus(); await find.evaluate(node => node.select());
  await paste();
  await page.evaluate(() => window.editClipboard.reject(new Error("fixture clipboard failure")));
  const notice = page.getByText("Use Ctrl+V to paste into the selected field.", { exact: true });
  await notice.waitFor();
  assert.ok(await focused(find));
  assert.equal(await find.inputValue(), "alpha");
  const box = await notice.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0);
  assert.equal(await notice.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest(".toast") === node.closest(".toast");
  }), true, "Clipboard failure remains visible above full Files");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "edit-target-full-files.png"), scale: "css" });
  }
  await paste();
  await page.evaluate(() => window.editClipboard.resolve("content"));
  await page.waitForFunction(() => document.querySelector('#find input').value === "content");
  assert.equal(await find.inputValue(), "content");
  await paste();
  await filter.focus();
  await page.evaluate(() => window.editClipboard.resolve("stale other field"));
  assert.equal(await find.inputValue(), "content");
  assert.equal(await filter.inputValue(), "alpha");
  await find.focus(); await find.evaluate(node => node.select());
  await paste();
  await find.evaluate(node => node.setSelectionRange(0, 0));
  await page.evaluate(() => window.editClipboard.resolve("stale selection"));
  assert.equal(await find.inputValue(), "content");
  assert.equal(await prompt.inputValue(), "Keep my draft");
  assert.deepEqual(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
