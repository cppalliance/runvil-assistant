import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

const desktopTest = { skip: process.platform !== "win32", timeout: 35000 };
const online = page => page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");

test("deleting one of two identically worded drafts survives a lost reply and reload", desktopTest, async t => {
  const { profile, fixture, launch } = await session(t);
  const file = join(profile, "state", "drafts.json");
  const draft = { text: "Same words", model: "" };
  await mkdir(join(profile, "state"));
  await writeFile(file, JSON.stringify(savedState({ items: [draft, draft], selected: 1 })));
  const { page, close } = await launch();
  const snapshots = [], deletes = [], replies = [];
  const retry = Promise.withResolvers();
  const stale = Promise.withResolvers();
  const ids = drafts => drafts.items.map(item => item.id);
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "delete") deletes.push(command.thread);
      server.send(frame);
      if (command.kind === "remember" && deletes.length === 2) stale.resolve(ids(command.drafts));
    });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      if (event.kind === "ready") snapshots.push(ids(event.drafts));
      if (event.kind === "deletion") {
        replies.push([event.thread, event.removed]);
        if (replies.length === 1) return Promise.all([client.close(), server.close()]);
        // Reload before the retry can update the sidebar or send a corrected list.
        retry.resolve();
        return;
      }
      client.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await online(page);
  const rows = page.locator("#chats .chat");
  assert.equal(await rows.count(), 2);
  const [kept, removed] = snapshots[0];
  assert.ok(kept && removed && kept !== removed);
  const prompt = page.locator("#prompt");
  await prompt.press("Control+Shift+Delete");
  await page.getByRole("dialog", { name: "Delete chat?" }).getByRole("button", { name: "Delete", exact: true }).click();
  await retry.promise;
  assert.deepEqual(await stale.promise, [kept, removed]);
  assert.deepEqual(deletes, [removed, removed]);
  assert.deepEqual(replies, [[removed, true], [removed, true]]);
  await page.reload();
  await online(page);
  assert.deepEqual(snapshots.slice(1), [[kept], [kept]]);
  assert.equal(await rows.count(), 1);
  assert.equal(await prompt.inputValue(), "");
  await rows.click();
  assert.equal(await prompt.inputValue(), draft.text);
  await prompt.fill("Retained draft");
  await close(true);
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(ids(saved), [kept]);
  assert.equal(saved.selected, 0);
  assert.equal(saved.items[0].text, "Retained draft");
  assert.equal(fixture.exchanges.length, 0);
});

test("the first Send and a stale draft restore as one chat", desktopTest, async t => {
  const { profile, fixture, launch } = await session(t);
  const draft = { id: "267ff68d-e438-4421-9c93-ccd4b9e194bb", text: "Check once", model: "openrouter/vendor/fixture" };
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ items: [draft], selected: 0 })));
  const { page, close } = await launch();
  const asks = [];
  let restored, draftIds;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") asks.push(command.thread);
      if (command.kind === "remember" && asks.length && !restored) return;
      server.send(frame);
    });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      if (event.kind === "ready") draftIds = event.drafts.items.map(item => item.id);
      if (event.kind === "resumed" && event.restore) {
        restored = [event.restore.input.thread, ...draftIds];
      }
      client.send(frame);
    });
  });
  await page.reload();
  await online(page);
  fixture.requestCommands({ path: "/probe.txt" });
  const prompt = page.locator("#prompt");
  await prompt.press("Enter");
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.waitFor();
  await page.reload();
  await approval.waitFor();
  assert.deepEqual(restored, [draft.id, draft.id]);
  assert.equal(await page.locator("#chats .chat").count(), 1);
  assert.equal(await prompt.inputValue(), "");
  assert.deepEqual(asks, [draft.id]);
  assert.equal(fixture.exchanges.length, 1);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), draft.text);
  await close(true);
});
