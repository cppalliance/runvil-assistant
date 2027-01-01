import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("reload reconstructs the last twenty admitted prompts in order across steering and lost delivery", {
  skip: process.platform !== "win32", timeout: 120000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], lost = [];
  const providerStarted = Promise.withResolvers(), draftSaved = Promise.withResolvers();
  const replayHeld = Promise.withResolvers(), restored = Promise.withResolvers(), completed = Promise.withResolvers();
  const finalPrompt = "Final admitted while delivery is lost";
  const draft = "Keep this unfinished draft\n  Exact spacing stays mine.";
  let finalKey, holdReplay = false, releaseReplay;
  const held = [];
  const wait = async (promise, label) => {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + ": " + JSON.stringify({
          lost, held: held.map(frame => { const wire = JSON.parse(frame); return wire.event?.kind ?? wire.kind; }),
          commands: commands.slice(-8).map(command => command.kind ?? "hello"), exchanges: fixture.exchanges.length,
        }))), 8000);
      })]);
    } finally { clearTimeout(timer); }
  };
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    const reload = holdReplay;
    let buffering = false;
    if (reload) releaseReplay = () => {
      buffering = false;
      holdReplay = false;
      for (const frame of held.splice(0)) client.send(frame);
    };
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (command.kind === "ask" && command.prompt === finalPrompt) {
        finalKey = { thread: command.thread, id: command.id };
      }
      server.send(frame);
      if (command.kind === "rememberFollowUp" && command.key.id === finalKey?.id && command.text === draft) {
        // The following real response proves the host processed the draft
        // snapshot before this page is replaced. It does not admit work.
        server.send(JSON.stringify({ kind: "listFolder", id: "recall-draft-saved", project: "missing", path: "/project" }));
      }
    });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      if (wire.kind === "folder" && wire.id === "recall-draft-saved") {
        draftSaved.resolve();
        return;
      }
      if (reload && holdReplay && (buffering || wire.kind === "history")) {
        buffering = true;
        held.push(frame);
        if (wire.kind === "history") replayHeld.resolve();
        if (wire.kind === "resumed" && wire.key.id === finalKey?.id) restored.resolve(wire);
        if (wire.kind === "turn" && wire.key.id === finalKey?.id && wire.event.kind === "answer") completed.resolve();
        return;
      }
      if (!reload && wire.kind === "turn" && wire.key.id === finalKey?.id) {
        // Lose all host turn delivery in the first document. Preview only
        // proves the provider is running; the exact restored Input below
        // supplies the positive admission evidence after reload.
        lost.push(wire.event.kind);
        if (wire.event.kind === "preview") providerStarted.resolve();
        return;
      }
      client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const queue = page.getByRole("region", { name: "Queued messages" });
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const finish = async text => {
    fixture.finish(text);
    await page.locator(".answer").last().getByText("Hello" + text, { exact: true }).waitFor();
    await stop.waitFor({ state: "hidden" });
  };
  const send = async text => {
    await prompt.fill(text);
    await prompt.press("Enter");
    await live();
  };
  await send("Other chat only");
  await finish(" other chat");
  await prompt.press("Control+n");
  await chooseModel(page);
  const expected = [], repeated = "Repeated instruction";
  for (let index = 1; index <= 20; index++) {
    const text = index === 15 || index === 16 ? repeated : `Recall prompt ${index}`;
    await send(text);
    expected.push(text);
    if (index === 7) {
      await prompt.fill(repeated);
      await prompt.press("Control+Enter");
      await queue.getByRole("button", { name: "Steer", exact: true }).click();
      await queue.locator('li[aria-busy="true"]').waitFor();
      fixture.finish(" before steering");
      await page.locator(".question").getByText(repeated, { exact: true }).waitFor();
      await live();
      expected.push(repeated);
    }
    await finish(` completed ${index}`);
  }
  await prompt.fill(finalPrompt);
  await prompt.press("Enter");
  await wait(providerStarted.promise, "Provider preview intercepted before delivery");
  expected.push(finalPrompt);
  assert.deepEqual(lost, ["preview"]);
  assert.equal(fixture.exchanges.length, 23);
  assert.equal(await page.locator(".answer").last().textContent(), "");
  await prompt.fill(draft);
  await wait(draftSaved.promise, "Host follow-up snapshot barrier");

  holdReplay = true;
  await page.reload();
  await wait(replayHeld.promise, "Cold history held");
  const recovery = await wait(restored.promise, "Active turn restored behind history");
  assert.deepEqual(recovery.key, finalKey);
  assert.equal(recovery.restore.input.prompt, finalPrompt);
  assert.equal(recovery.restore.followUp, draft);
  assert.equal(held.map(JSON.parse).filter(wire => wire.kind === "history" && wire.turn.input.id === finalKey.id).length, 0,
    "The active turn is restored once, outside cold history");
  // Complete the already-admitted provider request while the new document
  // still lacks cold history. Release every original frame in wire order.
  fixture.finish(" completed during reload");
  await wait(completed.promise, "Active turn completed behind history");
  const buffered = held.map(JSON.parse);
  const historyComplete = buffered.findIndex(wire => wire.kind === "historyComplete");
  const resumed = buffered.findIndex(wire => wire.kind === "resumed" && wire.key.id === finalKey.id);
  const answer = buffered.findIndex(wire => wire.kind === "turn" && wire.key.id === finalKey.id && wire.event.kind === "answer");
  assert.ok(historyComplete >= 0 && resumed > historyComplete && answer > resumed);
  releaseReplay();
  await page.locator(".answer").last().getByText("Hello completed during reload", { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  assert.equal(await prompt.inputValue(), draft);
  assert.deepEqual(await page.locator(".question .prompt-text").allTextContents(), expected);

  const recent = expected.slice(-20).reverse();
  const panel = page.getByRole("dialog", { name: "Search sent prompts", exact: true });
  const query = panel.getByRole("combobox", { name: "Search sent prompts", exact: true });
  const search = async texts => {
    const original = await prompt.inputValue();
    await prompt.evaluate(node => node.setSelectionRange(3, 9, "backward"));
    const selection = await prompt.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]);
    await prompt.press("Control+r");
    await panel.waitFor();
    assert.deepEqual(await panel.getByRole("option").allTextContents(), [...new Set(texts)]);
    await query.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.equal(await prompt.inputValue(), original);
    assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection]), selection);
  };
  await search(recent);
  // With the terminal turn now in cold history, repeat the same assertions.
  // Neither replay path may duplicate its input or accepted steering.
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await page.locator(".answer").last().getByText("Hello completed during reload", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), draft);
  await search(recent);
  await prompt.fill("");
  for (const text of recent) {
    await prompt.press("ArrowUp");
    assert.equal(await prompt.inputValue(), text);
  }
  await prompt.press("ArrowUp");
  assert.equal(await prompt.inputValue(), recent[0], "Up wraps after exactly twenty submissions, including repeated text");
  await prompt.press("ArrowDown");
  assert.equal(await prompt.inputValue(), "");
  await prompt.fill(draft);
  await page.locator("nav .chat").filter({ hasText: "Other chat only" }).click();
  await search(["Other chat only"]);
  await prompt.fill("");
  await prompt.press("ArrowUp");
  assert.equal(await prompt.inputValue(), "Other chat only");
  assert.equal(fixture.exchanges.length, 23, "Recall and reload never submit model work");
  assert.equal(commands.filter(command => command.kind === "ask").length, 22);
  assert.equal(commands.filter(command => command.kind === "steer").length, 1);
  assert.equal(commands.filter(command => ["askQueued", "decide", "stop"].includes(command.kind)).length, 0);
  await desktop.close(true);
});
