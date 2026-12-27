import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "./desktop.mjs";

for (const [scenario, steer, missStop, consume] of [
  ["pending approval", false, false],
  ["unconsumed steering and a missed Stop", true, true],
  ["a missed steering confirmation", true, false, true],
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
    const stopped = Promise.withResolvers();
    const consumed = Promise.withResolvers();
    const marker = crypto.randomUUID();
    let withhold = missStop;
    await page.routeWebSocket("**/socket", client => {
      const server = client.connectToServer();
      client.onMessage(frame => {
        const command = JSON.parse(frame);
        if (command.kind === "ask") asks.push(command);
        if (["decide", "steer", "stop"].includes(command.kind)) commands.push(command);
        if (command.restore) recovered.push(command.recover);
        server.send(frame);
        // The draft follows both enqueues and any steer. Fence those writes
        // with a read that cannot touch a real project.
        if (command.kind === "rememberFollowUp" && command.text === draft && asks.length === 1) {
          server.send(JSON.stringify({ kind: "listFolder", id: marker, project: "missing", path: "/project" }));
        }
      });
      server.onMessage(frame => {
        const event = JSON.parse(frame);
        if (event.kind === "folder" && event.id === marker) return saved.resolve();
        if (["steered", "steerRejected"].includes(event.kind)) steeringEvents.push(event.kind);
        if (consume && event.kind === "steered" && steeringEvents.length === 1) {
          return consumed.resolve(event.request);
        }
        if (event.kind === "stopped" && withhold) {
          withhold = false;
          return stopped.resolve(event.id);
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
    const card = page.getByRole("region", { name: "Command approval" });
    const command = "printf queue-probe";
    const review = card.getByText(command, { exact: true });
    const checkDraft = async () => {
      assert.equal(await prompt.inputValue(), draft);
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage])), /queue-private/);
    };
    fixture.requestCommands(command);
    await prompt.fill(original);
    await prompt.press("Enter");
    await review.waitFor();
    const key = { thread: asks[0].thread, id: asks[0].id };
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
    if (consume) {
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
      assert.deepEqual(JSON.stringify(fixture.exchanges[1].messages).match(/queue-private-\w+/g), [second]);
      await desktop.close(true);
      return;
    }
    await stop.click();
    if (missStop) {
      assert.equal(await stopped.promise, key.id);
      assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("runvil.pendingTurn"))), key);
      await page.reload();
    }
    await page.getByText("Stopped", { exact: true }).waitFor();
    await queue.getByText("Queue paused because you interrupted").waitFor();
    assert.equal(await card.count(), 0);
    assert.deepEqual(await rows(), [first, second]);
    assert.deepEqual(await busy(), []);
    assert.ok(await remove.isEnabled());
    assert.ok(await resume.isEnabled());
    assert.deepEqual(recovered, missStop ? [key, key] : [key]);
    assert.equal(asks.length, 1);
    assert.equal(fixture.exchanges.length, 1);
    assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /queue-private/);
    await checkDraft();

    await resume.click();
    const live = page.locator(".answer").last().getByText("Hello", { exact: true });
    const markers = index => JSON.stringify(fixture.exchanges[index].messages).match(/queue-private-\w+/g);
    await live.waitFor();
    assert.deepEqual(await rows(), [second]);
    assert.deepEqual(markers(1), [first]);
    await checkDraft();
    fixture.finish(" first done");
    await page.locator(".question").getByText(second, { exact: true }).waitFor();
    await live.waitFor();
    assert.ok(await queue.isHidden());
    assert.deepEqual(markers(2), [first, second]);
    fixture.finish(" second done");
    await page.getByText("Hello second done", { exact: true }).waitFor();
    await stop.waitFor({ state: "hidden" });
    await checkDraft();
    assert.deepEqual(asks.map(ask => ask.prompt), [original, first, second]);
    assert.ok(asks.every(ask => ask.thread === key.thread));
    assert.equal(new Set(asks.map(ask => ask.id)).size, 3);
    assert.deepEqual(commands.map(command => command.kind), steer ? ["steer", "stop"] : ["stop"]);
    assert.deepEqual(commands.at(-1).key, key);
    if (steer) {
      assert.deepEqual(commands[0].key, key);
      assert.equal(commands[0].text, second);
    }
    assert.deepEqual(steeringEvents, []);
    assert.equal(fixture.exchanges.length, 3);
    await desktop.close(true);
    assert.doesNotMatch(await readFile(join(profile, "state", "drafts.json"), "utf8"), /queue-private/);
  });
}
