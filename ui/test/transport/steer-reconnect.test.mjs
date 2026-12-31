import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

for (const scenario of [
  "lost request", "late admission", "lost queue snapshot",
  "late admission during edit", "late admission during canceled edit",
]) {
  test("Steer across socket reconnect with " + scenario, {
    skip: process.platform !== "win32", timeout: 45000,
  }, async t => {
    const { fixture, launch } = await session(t);
    const desktop = await launch();
    const { page } = desktop;
    const same = "Keep the reply short";
    const draft = "Separate composer text";
    const changed = "Expand the second paragraph";
    const saving = scenario === "late admission during edit";
    const editing = saving || scenario === "late admission during canceled edit";
    const asks = [], steers = [], decisions = [], consumed = [];
    const rejoined = Promise.withResolvers();
    const receivedLate = Promise.withResolvers();
    const reduced = Promise.withResolvers();
    const revised = Promise.withResolvers();
    let original, remaining, lostSnapshot = false;
    await page.routeWebSocket("**/socket", client => {
      const server = client.connectToServer();
      let reconnect = false;
      const disconnect = () => Promise.all([client.close(), server.close()]);
      const barrier = id => server.send(JSON.stringify({
        kind: "listFolder", id, project: "missing", path: "/project",
      }));
      client.onMessage(frame => {
        const message = JSON.parse(frame);
        if (message.recover?.some(item => !item.restore)) reconnect = true;
        if (message.kind === "ask") asks.push(message.id);
        if (message.kind === "decide") decisions.push(message.decision);
        if (message.kind === "rememberFollowUp" && message.queue) {
          if (!original && message.queue.length === 2) {
            original = message.queue;
            // Simulate a missed snapshot independently of steering admission.
            if (scenario === "lost queue snapshot") {
              lostSnapshot = true;
              return;
            }
          }
          if (consumed.length) {
            remaining = message.queue;
            if (remaining.length === 1) reduced.resolve(message);
            if (remaining.length === 2) revised.resolve(message);
          }
          if (reconnect && message.queue.length === 2 && message.text === draft) {
            reconnect = false;
            server.send(frame);
            barrier("reasserted");
            return;
          }
        }
        if (message.kind === "steer") {
          steers.push(message);
          if (steers.length === 1) {
            if (scenario !== "lost queue snapshot") return disconnect();
            server.send(frame);
            barrier("admitted");
            return;
          }
        }
        server.send(frame);
      });
      server.onMessage(frame => {
        const wire = JSON.parse(frame);
        const event = wire.kind === "turn" ? wire.event : wire;
        if (event.kind === "folder") {
          if (event.id === "admitted") return disconnect();
          if (event.id === "reasserted") {
            // Delay the original request until after the reconnect snapshot.
            // Inject it exactly once, separately from any UI retransmission.
            return rejoined.resolve(() => {
              server.send(JSON.stringify(steers[0]));
              barrier("late");
            });
          }
          if (event.id === "late") return receivedLate.resolve();
        }
        if (event.kind === "steered") consumed.push(event.request);
        client.send(frame);
      });
    });
    await page.reload();
    await page.waitForFunction(() => document.getElementById("connection")?.textContent === "", undefined, { polling: 100 });
    await chooseModel(page);
    const prompt = page.getByRole("textbox", { name: "Message" });
    const queue = page.getByRole("region", { name: "Queued messages" });
    const rows = () => queue.locator("li > span").allTextContents();
    const busy = queue.locator('li[aria-busy="true"]');
    const removeSecond = queue.getByRole("button", { name: "Delete queued message 2" });
    const card = page.getByRole("region", { name: "Permission requested · Read" });
    const deny = card.getByRole("button", { name: "Deny" });
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    fixture.requestCommands({ path: "/blocked.txt" });
    await prompt.fill("Wait for my review");
    await prompt.press("Enter");
    await deny.waitFor();
    for (let i = 0; i < 2; i++) {
      await prompt.fill(same);
      await prompt.press("Control+Enter");
    }
    await prompt.fill(draft);
    await queue.getByRole("button", { name: "Steer", exact: true }).nth(1).click();
    const deliverLate = await rejoined.promise;
    await deny.waitFor();
    assert.equal(steers.length, 1);
    assert.notEqual(original[0].id, original[1].id);
    assert.equal(steers[0].request, original[1].id);
    assert.deepEqual(await rows(), [same, same]);
    assert.equal(await prompt.inputValue(), draft);
    assert.equal(fixture.exchanges.length, 1);
    if (scenario === "lost queue snapshot") {
      assert.ok(lostSnapshot);
      // The new socket has now restored the missing queue. A fresh page
      // must still know which row was admitted while that queue was stale.
      await page.reload();
      await deny.waitFor();
      assert.deepEqual(await rows(), [same, same]);
      assert.equal(await busy.count(), 1);
      assert.ok(await removeSecond.isDisabled());
    } else {
      assert.equal(await busy.count(), 0, "the dropped Steer was never admitted");
      assert.ok(await removeSecond.isEnabled());
      if (scenario === "lost request") {
        await stop.click();
        await page.getByText("Stopped", { exact: true }).waitFor();
        assert.deepEqual(await rows(), [same, same]);
        assert.deepEqual(consumed, []);
        assert.deepEqual(decisions, []);
        assert.equal(fixture.exchanges.length, 1);
        await desktop.close(true);
        return;
      }
      if (editing) {
        // Reconnect unlocked both copies. Edit the exact row whose original
        // request is about to reach the actor, keeping the other copy intact.
        await queue.getByRole("button", { name: "Queued message actions" }).nth(1).click();
        await queue.getByRole("menuitem", { name: "Edit message" }).click();
        assert.equal(await prompt.inputValue(), same);
        if (saving) await prompt.fill(changed);
        assert.deepEqual(await rows(), [same]);
      }
      deliverLate();
      await receivedLate.promise;
    }
    await deny.click();
    await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
    assert.deepEqual(await rows(), [same]);
    assert.equal(await busy.count(), 0);
    // The original must already have left the reload snapshot before
    // the user saves or cancels. Keep the reply streaming until then.
    const saved = await reduced.promise;
    assert.deepEqual(saved.queue, [original[0]]);
    assert.equal(saved.text, draft);
    if (editing) {
      assert.equal(await prompt.inputValue(), saving ? changed : same);
      await prompt.click();
      await prompt.press(saving ? "Enter" : "Control+z");
      assert.equal(await prompt.inputValue(), draft);
      assert.deepEqual(await rows(), saving ? [same, changed] : [same]);
      if (saving) {
        const update = await revised.promise;
        assert.equal(update.text, draft);
        assert.deepEqual(update.queue[0], original[0]);
        assert.equal(update.queue[1].text, changed);
        assert.ok(!original.some(row => row.id === update.queue[1].id));
      }
    }
    fixture.finish(" done");
    await stop.waitFor({ state: "hidden" });
    assert.deepEqual(remaining, saving ? (await revised.promise).queue : [original[0]]);
    assert.deepEqual(consumed, [original[1].id]);
    assert.deepEqual(decisions, ["deny"]);
    assert.equal(asks.length, 1);
    assert.equal(steers.length, 1);
    assert.equal(await prompt.inputValue(), draft);
    assert.ok(await queue.getByRole("button", { name: "Resume" }).isEnabled());
    assert.equal(fixture.exchanges.length, 2);
    const messages = JSON.stringify(fixture.exchanges[1].messages);
    assert.equal(messages.split(same).length - 1, 1);
    assert.ok(!messages.includes(changed) && !messages.includes(draft));
    await desktop.close(true);
  });
}
