import assert from "node:assert/strict";
import { mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const action = page => page.getByRole("button", { name: "Use text in new chat", exact: true });
const online = page => page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));

async function observe(page) {
  const commands = [], approvals = [];
  let client, server, blocked = false;
  await page.routeWebSocket("**/socket", connection => {
    if (blocked) return connection.close();
    client = connection;
    server = connection.connectToServer();
    const peer = server;
    connection.onMessage(frame => { commands.push(JSON.parse(frame)); peer.send(frame); });
    peer.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "ready") {
        event.models = { default: "openrouter/vendor/fixture" };
      }
      if (event.kind === "turn" && event.event.kind === "permission") approvals.push(event);
      connection.send(JSON.stringify(event));
    });
  });
  await page.reload();
  await online(page);
  return {
    commands, approvals,
    async offline() { blocked = true; await Promise.all([client.close(), server.close()]); },
    reconnect() { blocked = false; },
  };
}

async function copied(page, text) {
  const prompt = page.locator("#prompt");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node]),
    [text, text.length, text.length, true]);
  assert.ok(await page.locator("#transcript").isHidden());
  assert.ok(await page.locator("#selected").isHidden());
  assert.ok(await page.locator("#quotes").isHidden());
  assert.equal(await page.getByRole("region", { name: "Queued messages" }).count(), 0);
}

async function savedDraft(path, text) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const saved = JSON.parse(await readFile(path, "utf8"));
    if (saved.items.some(item => item.text === text)) return saved;
    await delay(50);
  }
  assert.fail("The unsent draft was not saved");
}

test("reuse exact failed text while source approval, queue, draft attachments and quotes remain independent", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project");
  await mkdir(root);
  await mkdir(join(profile, "state"));
  await writeFile(join(root, "source.txt"), "Project file for the pending review");
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }], selected: 0,
    items: [{ text: "Earlier failed prompt", project: "project", model: "openrouter/other/model" }],
  })));
  const desktop = await launch(), { page } = desktop;
  const wire = await observe(page);
  await page.setViewportSize({ width: 1160, height: 829 });
  const prompt = page.locator("#prompt");
  const text = "  Earlier failed prompt\n\t@project [removed.txt](/project/removed.txt)  \n";
  await page.locator("#source").setInputFiles({ name: "original.txt", mimeType: "text/plain", buffer: Buffer.from("Original attachment bytes") });
  await page.locator("#selected").getByText("original.txt", { exact: true }).waitFor();
  await prompt.fill(text);
  fixture.fail();
  await page.locator("#send").click();
  await page.locator("article").getByText(/model request failed/i).waitFor();
  fixture.announce("Review is waiting", { path: "/project/source.txt" });
  await prompt.fill("Later review");
  await page.locator("#send").click();
  const approval = page.locator(".approval");
  await approval.getByText("/project/source.txt", { exact: true }).waitFor();
  const identity = structuredClone(wire.approvals.at(-1));
  assert.ok(identity);
  await prompt.fill("Queued for the source chat");
  await prompt.press("Control+Enter");
  await page.getByRole("region", { name: "Queued messages" }).getByText("Queued for the source chat", { exact: true }).waitFor();
  await prompt.fill("Unsent source follow-up");
  await page.locator("#source").setInputFiles({ name: "follow-up.txt", mimeType: "text/plain", buffer: Buffer.from("Follow-up attachment bytes") });
  await page.locator("#selected").getByText("follow-up.txt", { exact: true }).waitFor();
  await page.locator(".progress-message").getByText("Review is waiting", { exact: true }).selectText();
  await page.getByRole("button", { name: "Add to chat", exact: true }).click();
  await page.locator("#quotes").getByText("1 selection", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Open file follow-up.txt", exact: true }).click();
  await page.locator("#file-source").getByText("Follow-up attachment bytes", { exact: true }).waitFor();
  const before = consequential(wire.commands).length;
  await action(page).first().hover();
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "message-draft-source.png"), scale: "css" });
  await action(page).first().click();
  await copied(page, text);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "message-draft-created.png"), scale: "css" });
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/fixture");
  assert.ok(await page.locator("#file-viewer").isHidden());
  assert.equal(consequential(wire.commands).length, before);
  assert.equal(fixture.exchanges.length, 2);
  const draft = wire.commands.filter(command => command.kind === "remember").at(-1).drafts.items.find(item => item.text === text);
  assert.equal(draft.project, "project");
  assert.equal(draft.effort, null);
  assert.equal(draft.plugins, null);
  await page.locator("nav .chat.running").click();
  assert.equal(await prompt.inputValue(), "Unsent source follow-up");
  await page.locator("#selected").getByText("follow-up.txt", { exact: true }).waitFor();
  await page.locator("#quotes").getByText("1 selection", { exact: true }).waitFor();
  await page.getByRole("region", { name: "Queued messages" }).getByText("Queued for the source chat", { exact: true }).waitFor();
  await approval.getByText("/project/source.txt", { exact: true }).waitFor();
  assert.deepEqual(wire.approvals, [identity]);
  assert.equal(consequential(wire.commands).length, before);
  await page.locator("nav .chat:not(.running)").filter({ hasText: "Earlier failed prompt" }).click();
  await copied(page, text);
  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const sent = wire.commands.filter(command => command.kind === "ask").at(-1);
  assert.equal(sent.prompt, text);
  assert.deepEqual(sent.files, []);
  assert.deepEqual(sent.quotes, []);
  assert.notEqual(sent.thread, wire.commands.find(command => command.kind === "ask").thread);
  assert.equal(fixture.exchanges.length, 3);
  fixture.finish(" independent reply");
  await page.locator(".answer-actions").waitFor();
  await desktop.close(true);
});

test("held Enter under either send preference and native Space create one unsent draft", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const wire = await observe(page);
  const prompt = page.locator("#prompt");
  const text = "Keyboard source\nKeep this exact text  ";
  await prompt.fill(text);
  await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish();
  await page.locator(".answer-actions").waitFor();
  const original = page.locator("nav .chat").filter({ hasText: "Keyboard source" }).last();
  const before = consequential(wire.commands).length;
  for (const preference of ["enter", "ctrlEnter"]) {
    await original.click();
    await prompt.focus();
    await page.keyboard.press("Control+Comma");
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    await settings.getByRole("button", { name: "General", exact: true }).click();
    await settings.getByRole("combobox", { name: "Send message with" }).selectOption(preference);
    await settings.getByRole("button", { name: "Close settings", exact: true }).click();
    const count = await page.locator("nav .chat").count();
    await action(page).focus();
    await page.keyboard.down("Enter");
    await copied(page, text);
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await copied(page, text);
    assert.equal(await page.locator("nav .chat").count(), count + 1);
    await page.keyboard.up("Enter");
    await copied(page, text);
  }
  await original.click();
  const count = await page.locator("nav .chat").count();
  await action(page).focus();
  await page.keyboard.down("Space");
  await page.keyboard.down("Space");
  assert.equal(await page.locator("nav .chat").count(), count);
  await page.keyboard.up("Space");
  await copied(page, text);
  assert.equal(await page.locator("nav .chat").count(), count + 1);
  assert.equal(consequential(wire.commands).length, before);
  assert.equal(fixture.exchanges.length, 1);
  await prompt.press("Control+Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  fixture.finish();
  await page.locator(".answer-actions").waitFor();
  await desktop.close(true);
});

test("restored text opens offline and ordinary failed draft saving retries on the next edit", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const wire = await observe(page);
  const prompt = page.locator("#prompt"), text = "Restored source\n  preserved whitespace\t";
  await prompt.fill(text);
  await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish();
  await page.locator(".answer-actions").waitFor();
  await page.reload();
  await online(page);
  await page.locator("nav .chat").filter({ hasText: "Restored source" }).click();
  await action(page).waitFor();
  const before = consequential(wire.commands).length;
  await wire.offline();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent !== "");
  await action(page).click();
  await copied(page, text);
  assert.ok(await page.locator("#send").isDisabled());
  wire.reconnect();
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await online(page);
  await copied(page, text);
  const path = join(profile, "state", "drafts.json");
  await savedDraft(path, text);
  const previous = await readFile(path, "utf8");
  await rename(path, path + ".before");
  await mkdir(path);
  await page.locator("nav .chat").filter({ hasText: "Restored source" }).last().click();
  await action(page).click();
  await copied(page, text);
  const warning = page.locator("#draft-warning");
  await warning.getByText(/Couldn’t save drafts.*next edit will retry.*Copy any changes before closing/).waitFor();
  assert.equal(await prompt.inputValue(), text);
  assert.equal(await readFile(path + ".before", "utf8"), previous);
  await rmdir(path);
  await rename(path + ".before", path);
  await prompt.fill(text + " after retry");
  await warning.waitFor({ state: "hidden" });
  await savedDraft(path, text + " after retry");
  await page.reload();
  await online(page);
  assert.equal(await prompt.inputValue(), text + " after retry");
  assert.equal(consequential(wire.commands).length, before);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
