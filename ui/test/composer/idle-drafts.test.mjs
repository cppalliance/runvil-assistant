import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
async function intercept(page, commands, omitInput, recovered) {
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") commands.push(command);
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "ready" && recovered) {
        event.drafts.idleDrafts = [recovered];
        event.idleDraftRecovery = [{ thread: recovered.thread, submission: recovered.submission, state: "used" }];
        client.send(JSON.stringify(event));
        return;
      }
      // An isolated recovery fixture withholds one public input while leaving
      // its consumed receipt authoritative. No model or tool work is replayed.
      if (event.kind !== "history" || event.turn.input.id !== omitInput) client.send(frame);
    });
  });
  await page.reload();
}
async function complete(page, fixture, text, ending) {
  await page.locator("#prompt").fill(text);
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(ending);
  await page.locator(".answer").last().getByText("Hello" + ending, { exact: true }).waitFor();
  await page.locator(".answer-actions").last().waitFor();
}
async function selectChat(page, title) {
  await page.locator("nav .chat").filter({ hasText: title }).click();
}

test("idle follow-up survives restart with stable identity and a stale post-Send snapshot cannot revive it", options, async t => {
  const { profile, fixture, launch } = await session(t), commands = [];
  const path = join(profile, "state", "drafts.json");
  let desktop = await launch(), page = desktop.page;
  await intercept(page, commands);
  await chooseModel(page);
  await complete(page, fixture, "Idle text conversation", " baseline");
  await page.locator("#prompt").fill("Follow-up saved across restart");
  await desktop.close(true);
  const saved = JSON.parse(await readFile(path, "utf8")).idleDrafts[0];
  assert.equal(saved.text, "Follow-up saved across restart");
  assert.equal(fixture.exchanges.length, 1);

  desktop = await launch(); page = desktop.page;
  await intercept(page, commands);
  await selectChat(page, "Idle text conversation");
  assert.equal(await page.locator("#prompt").inputValue(), saved.text);
  assert.equal(fixture.exchanges.length, 1, "restarting restores text without model work");
  await desktop.close(true);
  const archivedState = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ ...archivedState, archived_threads: [saved.thread] }));
  desktop = await launch(); page = desktop.page;
  await intercept(page, commands);
  assert.equal(await page.locator("nav .chat").count(), 0, "an archived saved draft stays hidden until explicit restore");
  assert.equal(await page.locator("#prompt").inputValue(), "");
  await page.getByRole("button", { name: "Archived chats", exact: true }).click();
  const archived = page.getByRole("dialog", { name: "Archived chats", exact: true });
  await archived.getByRole("button", { name: "Idle text conversation Restore and open", exact: true }).click();
  await archived.waitFor({ state: "hidden" });
  await page.waitForFunction(text => document.querySelector("#prompt").value === text, saved.text);
  assert.equal(fixture.exchanges.length, 1);
  await page.locator("#prompt").fill("");
  await page.locator("#prompt").fill(saved.text);
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" follow-up");
  await page.locator(".answer").last().getByText("Hello follow-up", { exact: true }).waitFor();
  assert.equal(commands.at(-1).id, saved.submission);
  await desktop.close(true);
  const state = JSON.parse(await readFile(path, "utf8"));
  // Simulate a prior saved editor snapshot surviving a lost post-Send save.
  await writeFile(path, JSON.stringify({ ...state, idleDrafts: [saved] }));

  desktop = await launch(); page = desktop.page;
  await selectChat(page, "Idle text conversation");
  assert.equal(await page.locator("#prompt").inputValue(), "");
  assert.equal(await page.locator(".idle-draft").count(), 0);
  assert.equal(await page.locator(".prompt-text").getByText(saved.text, { exact: true }).count(), 1);
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});

test("consumed text without visible input stays copyable and Use as new requires an explicit empty-composer action", options, async t => {
  const { profile, fixture, launch } = await session(t), commands = [];
  const path = join(profile, "state", "drafts.json");
  let desktop = await launch(), page = desktop.page;
  await intercept(page, commands);
  await chooseModel(page);
  const text = "Original text retained for uncertain recovery";
  await complete(page, fixture, text, " first");
  await complete(page, fixture, "Visible follow-up", " second");
  const used = commands[0];
  await desktop.close(true);
  const state = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ ...state, idleDrafts: [{ thread: used.thread, submission: used.id, text }] }));

  desktop = await launch(); page = desktop.page;
  await intercept(page, commands, used.id, { thread: used.thread, submission: used.id, text });
  await selectChat(page, "Visible follow-up");
  const reference = page.locator(".idle-draft");
  await reference.getByText(/Message may already have been sent/).waitFor();
  assert.equal(await page.locator("#prompt").inputValue(), "");
  assert.equal(fixture.exchanges.length, 2);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async text => { window.copiedRecovery = text; } },
  }));
  await reference.getByRole("button", { name: "Copy saved message", exact: true }).click();
  assert.equal(await page.evaluate(() => window.copiedRecovery), text);
  await page.locator("#prompt").fill("Newer message wins");
  const use = reference.getByRole("button", { name: "Use as new message", exact: true });
  assert.equal(await use.isDisabled(), true);
  await reference.getByText(/Composer text is not saved/).waitFor();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.setViewportSize({ width: 620, height: 760 });
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "idle-text-reference-narrow.png"), scale: "css" });
  }
  await page.locator("#prompt").fill("");
  await use.click();
  await reference.waitFor({ state: "detached" });
  assert.equal(await page.locator("#prompt").inputValue(), text);
  assert.equal(fixture.exchanges.length, 2, "Use as new message fills the composer without sending");
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.notEqual(commands.at(-1).id, used.id);
  fixture.finish(" explicit retry");
  await page.locator(".answer").last().getByText("Hello explicit retry", { exact: true }).waitFor();
  await desktop.close(true);
});

test("removing the final attachment or quote saves idle text without another edit", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), page = desktop.page;
  let connected = page.waitForEvent("websocket");
  await page.reload();
  let socket = await connected;
  const remembered = present => socket.waitForEvent("framesent", { predicate: ({ payload }) => {
    const command = JSON.parse(String(payload));
    return command.kind === "remember" && Boolean(command.drafts.idleDrafts.length) === present;
  } });
  await chooseModel(page);
  await complete(page, fixture, "Context removal recovery", " completed");
  const text = "Keep text after removing context";
  let saving = remembered(true);
  await page.locator("#prompt").fill(text);
  const original = JSON.parse(String((await saving).payload)).drafts.idleDrafts[0];
  for (const kind of ["attachment", "quote"]) {
    saving = remembered(false);
    if (kind === "attachment") {
      await page.locator("#source").setInputFiles({ name: "temporary.txt", mimeType: "text/plain", buffer: Buffer.from("Excluded context") });
      await page.locator("#selected").getByText("temporary.txt", { exact: true }).waitFor();
    } else {
      await page.locator(".answer").last().evaluate(node => {
        const range = document.createRange(); range.selectNodeContents(node);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      });
      await page.locator("#add-quote").click();
    }
    await saving;
    saving = remembered(true);
    if (kind === "attachment") await page.locator("#selected").getByRole("button", { name: "Remove attachment", exact: true }).click();
    else await page.getByRole("button", { name: "Remove selected text attachment", exact: true }).click();
    assert.deepEqual(JSON.parse(String((await saving).payload)).drafts.idleDrafts, [original]);
    connected = page.waitForEvent("websocket");
    await page.reload(); socket = await connected;
    await selectChat(page, "Context removal recovery");
    assert.equal(await page.locator("#prompt").inputValue(), text);
    assert.equal(fixture.exchanges.length, 1, "restoration must not submit another request");
  }
  await desktop.close(true);
});
