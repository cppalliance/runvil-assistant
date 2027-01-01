import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("a missing confirmation and a refused retry cannot silently delete a draft", {
  skip: process.platform !== "win32", timeout: 30000,
}, async t => {
  const { fixture, launch } = await session(t);
  const { page, close } = await launch();
  const requests = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "delete") {
        requests.push(command.thread);
        // First write silently lost. A busy response to a retry does not
        // tell us whether the original request reached the server.
        if (requests.length === 1) return;
        if (requests.length === 2) {
          client.send(JSON.stringify({ kind: "deletion", thread: command.thread, removed: false }));
          return;
        }
      }
      server.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await chooseModel(page);
  const prompt = page.locator("#prompt");
  const text = "Keep this draft until confirmed";
  const dialog = page.getByRole("dialog", { name: "Delete chat?" });
  const confirm = dialog.getByRole("button", { name: "Delete", exact: true });
  const row = page.getByRole("button", { name: text, exact: true });
  await prompt.fill(text);
  const paste = "Local draft".padEnd(5000, "x");
  await prompt.evaluate((node, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, paste);
  const selected = page.locator("#selected");
  const restore = selected.getByRole("button", { name: "Show in text field" });
  const remove = selected.getByRole("button", { name: "Remove pasted text attachment" });
  await prompt.press("Control+Shift+Delete");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  assert.deepEqual(requests, []);
  assert.ok(await restore.isEnabled());
  assert.ok(await remove.isEnabled());
  for (const notice of [/Deletion is unconfirmed/, /Couldn’t delete the chat/]) {
    await prompt.press("Control+Shift+Delete");
    await confirm.click();
    await dialog.getByRole("alert").filter({ hasText: notice }).waitFor({ timeout: 10000 });
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator("#effort-notice").filter({ hasText: "Deletion is unconfirmed" }).waitFor();
    assert.ok(await row.isVisible());
    assert.ok(await page.locator("#send").isDisabled());
    assert.ok(await page.locator("#attach").isDisabled());
    assert.ok(await page.locator("#choose").isDisabled());
    assert.ok(await page.locator("#effort").isDisabled());
    assert.ok(await restore.isDisabled());
    assert.ok(await remove.isDisabled());
    await selected.getByRole("button", { name: "Open file Pasted text.txt", exact: true }).click();
    assert.equal(await page.locator("#file-source").textContent(), paste);
    await page.keyboard.press("Escape");
    assert.equal(await prompt.inputValue(), text);
  }
  await prompt.press("Control+Shift+Delete");
  await confirm.click();
  await row.waitFor({ state: "detached" });
  assert.deepEqual(requests, Array(3).fill(requests[0]));
  assert.ok(await prompt.isEditable());
  assert.ok(await page.locator("#attach").isEnabled());
  assert.ok(await selected.isHidden());
  assert.equal(await prompt.inputValue(), "");
  assert.equal(fixture.exchanges.length, 0);
  await close(true);
});

test("losing a successful Delete reply reconciles only that thread on reconnect", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "test", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  await writeFile(join(project.path, "note.txt"), "Local preview");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ projects: [project], items: [], selected: null })));
  const { page, close } = await launch();
  const asks = [], deletes = [], replies = [], previews = [];
  const rejoin = Promise.withResolvers();
  const acknowledged = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let heldFrames;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") asks.push(command.thread);
      if (command.kind === "delete") deletes.push(command.thread);
      if (command.kind === "previewFile") previews.push(command.path);
      server.send(frame);
    });
    server.onMessage(frame => {
      if (heldFrames) {
        heldFrames.push(frame);
        return;
      }
      const event = JSON.parse(frame);
      if (event.kind === "deletion") {
        replies.push([event.thread, event.removed]);
        // Rust has already forgotten the chat. Lose only the acknowledgement.
        if (replies.length === 1) return Promise.all([client.close(), server.close()]);
        acknowledged.resolve(() => client.send(frame));
        return;
      }
      if (event.kind === "ready" && replies.length === 1) {
        // Delay the handshake without letting later frames overtake it.
        heldFrames = [];
        rejoin.resolve(() => {
          client.send(frame);
          const queued = heldFrames;
          heldFrames = undefined;
          for (const next of queued) client.send(next);
        });
        return;
      }
      client.send(frame);
    });
  });
  const online = () => page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await online();
  const prompt = page.getByRole("textbox", { name: "Message" });
  const complete = async (text, response) => {
    await prompt.fill(text);
    await prompt.press("Enter");
    const answer = page.locator(".answer").last();
    await answer.getByText("Hello", { exact: true }).waitFor();
    fixture.finish(response);
    await answer.getByText("Hello" + response, { exact: true }).waitFor();
  };
  await chooseModel(page);
  await complete("Keep this discussion", " retained");
  await prompt.fill("Continue the retained chat");
  const folder = page.getByRole("group", { name: "Runvil", exact: true });
  await folder.getByRole("button", { name: "Start new chat in Runvil" }).click();
  await chooseModel(page);
  await complete("Delete this discussion", " discarded");
  const [kept, removed] = asks;
  assert.notEqual(kept, removed);
  await page.locator("#toggle-panel").click();
  await page.getByRole("treeitem", { name: "note.txt", exact: true }).click();
  const source = page.locator("#file-source");
  await source.filter({ hasText: "Local preview" }).waitFor();
  await source.press("Escape");
  await page.locator("#file-viewer").waitFor({ state: "hidden" });
  await prompt.fill("Delete only this draft");
  await prompt.press("Control+Shift+Delete");
  const dialog = page.getByRole("dialog", { name: "Delete chat?" });
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  const deliverReady = await rejoin.promise;
  assert.deepEqual(replies, [[removed, true]]);
  // Closing an error dialog must not cancel the confirmed operation.
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  deliverReady();
  await online();
  const deliverAck = await acknowledged.promise;
  await page.locator("#effort-notice").filter({ hasText: "Deletion is unconfirmed" }).waitFor();
  assert.equal(await prompt.isEditable(), false);
  assert.ok(await page.locator("#send").isDisabled());
  await prompt.press("ArrowUp");
  await prompt.press("Enter");
  assert.equal(await prompt.inputValue(), "Delete only this draft");
  await page.getByRole("button", { name: "Keep this discussion", exact: true }).click();
  assert.ok(await prompt.isEditable());
  await prompt.evaluate(node => node.setSelectionRange(2, 6));
  deliverAck();
  await folder.getByText("Delete this discussion", { exact: true }).waitFor({ state: "detached" });
  assert.deepEqual(await prompt.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]),
    [true, 2, 6]);
  await prompt.press("Control+Shift+t");
  assert.ok(await page.locator("#file-viewer").isHidden());
  assert.deepEqual(previews, ["/project/note.txt"]);
  assert.deepEqual(deletes, [removed, removed]);
  assert.deepEqual(replies, [[removed, true], [removed, true]]);
  assert.equal(fixture.exchanges.length, 2);

  // A late duplicate cannot dismiss a fresh confirmation for a different thread.
  await prompt.press("Control+Shift+Delete");
  await dialog.getByText("Keep this discussion", { exact: true }).waitFor();
  deliverAck();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await prompt.inputValue(), "Continue the retained chat");
  await complete("Continue the retained chat", " continued");
  assert.deepEqual(asks, [kept, removed, kept]);
  const history = JSON.stringify(fixture.exchanges[2].messages);
  assert.match(history, /Keep this discussion.*Hello retained.*Continue the retained chat/);
  assert.doesNotMatch(history, /Delete this discussion|Hello discarded/);
  assert.deepEqual(deletes, [removed, removed]);
  await close(true);
});
