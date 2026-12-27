import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session } from "./desktop.mjs";

test("allow Read ranges on one project file across reload, ask again next turn", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "demo", path: toNamespacedPath(join(profile, "Runvil")) };
  const file = "/project/note.txt", sibling = "/project/note.txt.bak";
  await mkdir(project.path);
  await writeFile(join(project.path, "note.txt"), "first marker\nsecond marker\nthird marker\nunrequested marker\n");
  await writeFile(join(project.path, "note.txt.bak"), "private sibling\n");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    projects: [project], selected: 0,
    items: [{ project: project.id, model: "openrouter/vendor/fixture", text: "Check the notes" }],
  }));

  const desktop = await launch();
  const { page } = desktop;
  const turns = [], decisions = [], streams = [];
  const release = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    const events = [];
    streams.push(events);
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") turns.push({ thread: command.thread, id: command.id });
      if (command.kind === "decide") decisions.push([command.key, command.step, command.decision]);
      server.send(frame);
    });
    let held = false;
    server.onMessage(async frame => {
      const event = JSON.parse(frame);
      if (event.step) events.push(event);
      // Hold the second result so the automatic running state is observable.
      if (event.kind === "output" && event.step === 2) held = true;
      if (held) await release.promise;
      client.send(frame);
    });
  });
  // Catch even a short-lived replay of an actionable approval.
  await page.addInitScript(() => {
    window.offered = new Set();
    new MutationObserver(() => {
      for (const card of document.querySelectorAll(".approval")) {
        if (card.querySelector("button")) window.offered.add(card.querySelector("pre").textContent);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const offered = () => page.evaluate(() => [...window.offered]);
  await page.reload();
  await page.setViewportSize({ width: 390, height: 720 });
  const prompt = page.getByRole("textbox", { name: "Message" });
  const read = page.getByRole("region", { name: "File read approval" });
  const range = (offset, path = file) => ({ path, offset, limit: 1 });
  const siblingReview = () => read.getByText(sibling, { exact: true }).waitFor();
  await page.waitForFunction(() => document.getElementById("prompt")?.value === "Check the notes");
  fixture.requestCommands(range(1), range(2), range(1, sibling), range(3));
  await prompt.click();
  await prompt.press("Enter");
  await read.getByText(file, { exact: true }).waitFor();
  await read.getByText(/Project Runvil · Read-only · Offset 1 · Limit 1/).waitFor();
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /marker|private sibling/);
  const options = read.getByRole("button", { name: "Approval options" });
  const menu = read.getByRole("menu", { name: "Approval options" });
  const once = menu.getByRole("menuitem", { name: "Allow once" });
  const grant = menu.getByRole("menuitem", { name: "Allow reads of this file for this turn", exact: true });
  const focused = item => item.evaluate(node => node === document.activeElement);
  await options.click();
  await once.waitFor();
  assert.ok(await focused(once));
  const explanation = "Later reads can send any range or the whole file to the model without asking again.";
  await grant.getByText(explanation, { exact: true }).waitFor();
  assert.equal(await grant.getAttribute("aria-description"), explanation);
  assert.equal(await menu.getByRole("menuitem").count(), 2);
  const box = await menu.boundingBox();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../read-grant.png"), scale: "css" });
  }
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 720);
  for (const item of [menu, grant]) {
    assert.ok(await item.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight),
      "The file grant and its explanation should fit without scrolling");
  }
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await focused(options));
  assert.deepEqual(decisions, []);
  await page.keyboard.press("Enter");
  await once.waitFor();
  await page.keyboard.press("ArrowDown");
  assert.ok(await focused(grant));
  await page.keyboard.press("Enter");
  const running = page.getByRole("region", { name: "Reading file", exact: true });
  await running.getByText(file, { exact: true }).waitFor();
  await running.getByText(/Offset 2 · Limit 1 · Allowed for this turn/).waitFor();
  assert.equal(await running.getByRole("button").count(), 0);
  assert.equal(await read.count(), 0);
  release.resolve();
  await siblingReview();
  assert.deepEqual(decisions, [[turns[0], 1, "readFileThisTurn"]]);
  assert.equal(fixture.exchanges.length, 1);
  const before = streams[0];
  assert.deepEqual(before.map(e => [e.kind, e.step]), [
    ["read", 1], ["toolStarted", 1], ["output", 1],
    ["read", 2], ["toolStarted", 2], ["output", 2], ["read", 3],
  ]);

  // The completed ranges must replay their saved results even if the file changes.
  await writeFile(join(project.path, "note.txt"), "changed one\nchanged two\nthird marker\nunrequested marker\n");
  await page.reload();
  await siblingReview();
  assert.deepEqual(streams[1], before);
  assert.deepEqual(await offered(), [sibling]);
  assert.equal(turns.length, 1);
  await read.getByRole("button", { name: "Deny" }).click();
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(await offered(), [sibling]);
  assert.deepEqual(decisions, [[turns[0], 1, "readFileThisTurn"], [turns[0], 3, "deny"]]);
  assert.deepEqual(streams[1].filter(e => e.kind === "read").map(e => e.automatic), [false, true, false, true]);
  assert.deepEqual(streams[1].filter(e => e.kind === "toolStarted").map(e => e.step), [1, 2, 4]);
  assert.equal(fixture.exchanges.length, 2);
  const results = fixture.exchanges[1].messages.filter(m => m.role === "tool");
  assert.deepEqual(results.map(m => m.tool_call_id), ["call0", "call1", "call2", "call3"]);
  assert.match(results[0].content, /first marker/);
  assert.match(results[1].content, /second marker/);
  assert.match(results[2].content, /declined this file read/);
  assert.match(results[3].content, /third marker/);
  assert.doesNotMatch(JSON.stringify(results), /private sibling|unrequested marker|changed one|changed two/);
  fixture.finish(" checked");
  await answer.getByText("Hello checked", { exact: true }).waitFor();
  await page.getByText(/^Worked for /).click();
  await page.getByText("Read a file", { exact: true }).first().click();
  await page.getByText("Read · " + file, { exact: true }).nth(1).press("Enter");
  await page.getByText("Project Runvil · Read-only · Offset 2 · Limit 1 · Allowed for this turn", { exact: true }).waitFor();

  fixture.requestCommands(range(1));
  await prompt.fill("Check again");
  await prompt.press("Enter");
  await read.getByText(file, { exact: true }).waitFor();
  await read.getByRole("button", { name: "Allow once" }).waitFor();
  assert.equal(turns.length, 2);
  assert.equal(turns[0].thread, turns[1].thread);
  assert.notEqual(turns[0].id, turns[1].id);
  assert.deepEqual(decisions, [[turns[0], 1, "readFileThisTurn"], [turns[0], 3, "deny"]]);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.deepEqual(streams[1].filter(e => e.id === turns[1].id).map(e => [e.kind, e.automatic]), [["read", false]]);
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});
