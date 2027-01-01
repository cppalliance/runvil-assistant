import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

for (const [scenario, steer, lost, readOnly] of [
  ["pending approval", false],
  ["unconsumed steering and a lost Stop request", true, "stop"],
  ["a lost Stop and read-only recovery storage", true, "stop", true],
  ["unconsumed steering and a lost Stopped reply", true, "stopped"],
  ["a missed steering confirmation", true, "steered"],
]) {
  test("reload keeps two messages paused across " + scenario, {
    skip: process.platform !== "win32", timeout: 55000,
  }, async t => {
    const { fixture, launch, profile } = await session(t);
    const desktop = await launch();
    const { page } = desktop;
    const original = "Wait for my review";
    const first = "queue-private-first";
    const second = "queue-private-second";
    const draft = "  queue-private-draft\n  Keep these spaces.  \n";
    const asks = [], commands = [], steeringEvents = [], recovered = [];
    const saved = Promise.withResolvers();
    const dropped = Promise.withResolvers();
    const consumed = Promise.withResolvers();
    const marker = crypto.randomUUID();
    let withhold = lost;
    await page.routeWebSocket("**/socket", client => {
      const server = client.connectToServer();
      client.onMessage(frame => {
        const command = JSON.parse(frame);
        if (command.kind === "ask") asks.push(command);
        if (command.kind === "askQueued") asks.push(command.input);
        // Withhold any subsequent write for this queued turn. Restoration must
        // work even when only its submission reached Rust before the reload.
        if (!steer && asks.length === 2 && command.kind === "rememberFollowUp") return;
        if (["decide", "steer", "stop"].includes(command.kind)) commands.push(command);
        if (command.recover?.some(item => item.restore)) recovered.push(...command.recover.map(item => item.key));
        if (command.kind === "stop" && withhold === "stop") {
          withhold = undefined;
          return dropped.resolve(command.key.id);
        }
        server.send(frame);
        // The draft follows both enqueues and any steer. Fence those writes
        // with a read that cannot touch a real project.
        if (command.kind === "rememberFollowUp" && command.text === draft && asks.length === 1) {
          server.send(JSON.stringify({ kind: "listFolder", id: marker, project: "missing", path: "/project" }));
        }
      });
      server.onMessage(frame => {
        const wire = JSON.parse(frame);
        const event = wire.kind === "turn" ? wire.event : wire;
        if (event.kind === "folder" && event.id === marker) return saved.resolve();
        if (["steered", "steerRejected"].includes(event.kind)) steeringEvents.push(event.kind);
        if (lost === "steered" && event.kind === "steered" && steeringEvents.length === 1) {
          return consumed.resolve(event.request);
        }
        if (event.kind === "stopped" && withhold === "stopped") {
          withhold = undefined;
          return dropped.resolve(event.id);
        }
        client.send(frame);
      });
    });
    await page.reload();
    await page.waitForFunction(() => document.getElementById("connection")?.textContent === "", undefined, { polling: 100 });
    await chooseModel(page);
    const prompt = page.getByRole("textbox", { name: "Message" });
    const queue = page.getByRole("region", { name: "Queued messages" });
    const rows = () => queue.locator("li > span").allTextContents();
    const busy = () => queue.locator('li[aria-busy="true"] > span').allTextContents();
    const remove = queue.getByRole("button", { name: "Delete queued message 2" });
    const resume = queue.getByRole("button", { name: "Resume" });
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    const card = page.getByRole("region", { name: "Permission requested · Read" });
    const command = "/queue-probe.txt";
    const review = card.getByText(command, { exact: true });
    const checkDraft = async () => {
      assert.equal(await prompt.inputValue(), draft);
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage])), /queue-private/);
    };
    if (!steer) {
      await prompt.fill(" \u0085\t");
      assert.ok(await page.locator("#send").isDisabled());
      await prompt.press("Enter");
      assert.equal(asks.length, 0);
    }
    fixture.requestCommands({ path: command });
    await prompt.fill(original);
    await prompt.press("Enter");
    await review.waitFor();
    const key = { thread: asks[0].thread, id: asks[0].id };
    if (!steer) {
      // A pasted Next Line is blank to Rust. Keep it out of the snapshot
      // so both real messages below still survive reload.
      await prompt.fill("\u0085");
      await prompt.press("Control+Enter");
      assert.equal(await prompt.inputValue(), "\u0085");
      assert.ok(await queue.isHidden());
    }
    for (const text of [first, second]) {
      await prompt.fill(text);
      await prompt.press("Control+Enter");
    }
    // Approval blocks the next inference boundary. The second row is still
    // unsent even after its steering request has reached the actor.
    if (steer) await queue.getByRole("button", { name: "Steer", exact: true }).nth(1).click();
    await prompt.fill(draft);
    await saved.promise;
    assert.deepEqual(await rows(), [first, second]);
    await checkDraft();

    await page.reload();
    await review.waitFor();
    assert.equal(await card.count(), 1);
    await queue.getByText("Queue paused", { exact: true }).waitFor();
    assert.deepEqual(await rows(), [first, second]);
    assert.deepEqual(await busy(), steer ? [second] : []);
    assert.equal(await remove.isDisabled(), steer);
    assert.ok(await resume.isDisabled());
    await checkDraft();
    if (lost === "steered") {
      await card.getByRole("button", { name: "Deny" }).click();
      assert.equal(await consumed.promise, commands[0].request);
      await page.reload();
      await page.locator(".question").getByText(second, { exact: true }).waitFor();
      await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
      assert.deepEqual(await rows(), [first]);
      assert.deepEqual(await busy(), []);
      await checkDraft();
      fixture.finish(" after steering");
      await stop.waitFor({ state: "hidden" });
      assert.ok(await resume.isEnabled());
      assert.deepEqual(steeringEvents, ["steered", "steered"]);
      assert.deepEqual(commands.map(command => command.kind), ["steer", "decide"]);
      assert.equal(asks.length, 1);
      assert.equal(fixture.exchanges.length, 2);
      assert.deepEqual(fixture.exchanges[1].messages.map(message => message.content).join("\n").match(/queue-private-\w+/g), [second]);
      await desktop.close(true);
      return;
    }
    await stop.click();
    if (lost) {
      assert.equal(await dropped.promise, key.id);
      assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("runvil.pendingTurn"))), [key]);
      assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("runvil.pendingStop"))), [key]);
      if (readOnly) await page.addInitScript(() => {
        const remove = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function (name) {
          if (name !== "runvil.pendingStop") return remove.call(this, name);
          Storage.prototype.removeItem = remove;
          throw new DOMException("Storage is read-only", "SecurityError");
        };
      });
      await page.reload();
      if (readOnly) {
        await review.waitFor();
        assert.deepEqual(commands.map(command => command.kind), ["steer", "stop"]);
        assert.ok(await stop.isEnabled());
        await stop.click();
      }
    }
    await page.getByText("Stopped", { exact: true }).waitFor();
    await queue.getByText("Queue paused because you interrupted").waitFor();
    assert.equal(await card.count(), 0);
    assert.deepEqual(await rows(), [first, second]);
    assert.deepEqual(await busy(), []);
    assert.ok(await remove.isEnabled());
    assert.equal(await resume.isEnabled(), !steer);
    assert.equal(await page.evaluate(() => sessionStorage.getItem("runvil.pendingStop")), null);
    assert.deepEqual(recovered, lost ? [key, key] : [key]);
    assert.equal(asks.length, 1);
    assert.equal(fixture.exchanges.length, 1);
    assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /queue-private/);
    await checkDraft();

    if (steer) {
      // Stopped does not prove whether the earlier steer was consumed. Review
      // its retained receipt explicitly before releasing any waiting work.
      const reference = queue.locator(".idle-draft");
      await reference.getByText(/Saved queued message needs review/).waitFor();
      assert.equal(await reference.locator("pre").textContent(), second);
      await reference.getByRole("button", { name: "Dismiss saved queued reference", exact: true }).click();
      await reference.waitFor({ state: "detached" });
      assert.deepEqual(await rows(), [first]);
      assert.equal(asks.length, 1);
      assert.ok(await resume.isEnabled());
      await checkDraft();
    }

    await resume.click();
    const live = page.locator(".answer").last().getByText("Hello", { exact: true });
    // The adapter keeps blocks and derives content from them; count text once.
    const markers = index => fixture.exchanges[index].messages.map(message => message.content).join("\n").match(/queue-private-\w+/g);
    await live.waitFor();
    assert.deepEqual(await rows(), steer ? [] : [second]);
    assert.deepEqual(markers(1), [first]);
    await checkDraft();
    if (!steer) {
      await page.reload();
      await live.waitFor();
      await queue.getByText("Queue paused", { exact: true }).waitFor();
      assert.deepEqual(await rows(), [second]);
      await checkDraft();
      assert.equal(fixture.exchanges.length, 2);
    }
    fixture.finish(" first done");
    if (!steer) {
      await resume.click();
      await page.locator(".question").getByText(second, { exact: true }).waitFor();
      await live.waitFor();
      assert.deepEqual(await rows(), []);
      assert.ok(await queue.locator(".idle-draft").isVisible());
      assert.deepEqual(markers(2), [first, second]);
      fixture.finish(" second done");
      await page.getByText("Hello second done", { exact: true }).waitFor();
    } else await page.getByText("Hello first done", { exact: true }).waitFor();
    await stop.waitFor({ state: "hidden" });
    await checkDraft();
    const expectedPrompts = steer ? [original, first] : [original, first, second];
    assert.deepEqual(asks.map(ask => ask.prompt), expectedPrompts);
    assert.ok(asks.every(ask => ask.thread === key.thread));
    assert.equal(new Set(asks.map(ask => ask.id)).size, expectedPrompts.length);
    const expected = steer ? ["steer", "stop"] : ["stop"];
    if (lost === "stop") expected.push("stop");
    assert.deepEqual(commands.map(command => command.kind), expected);
    for (const command of commands) assert.deepEqual(command.key, key);
    if (steer) assert.equal(commands[0].text, second);
    assert.deepEqual(steeringEvents, []);
    assert.equal(fixture.exchanges.length, expectedPrompts.length);
    await desktop.close(true);
    const savedText = await readFile(join(profile, "state", "drafts.json"), "utf8");
    const persisted = JSON.parse(savedText);
    // The untouched idle draft is intentionally durable; consumed or explicitly
    // dismissed queued instructions must no longer be saved for another send.
    assert.deepEqual(persisted.queuedDrafts ?? [], []);
    assert.doesNotMatch(savedText, /queue-private-(first|second)/);
    assert.deepEqual(persisted.idleDrafts.map(({ thread, text }) => ({ thread, text })), [{ thread: key.thread, text: draft }]);
    assert.ok(!asks.some(ask => ask.id === persisted.idleDrafts[0].submission));
  });
}
