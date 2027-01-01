import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("palette hands off to prompt recall without sending, losing drafts, or retargeting a stale chat", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt");
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  const actionQuery = page.locator("#command-query");
  const action = palette.getByRole("option", { name: "Search sent prompts", exact: true });
  const recall = page.getByRole("dialog", { name: "Search sent prompts", exact: true });
  const query = recall.getByRole("combobox");
  const open = async () => {
    await page.keyboard.press("Control+Shift+p");
    await palette.waitFor();
    await actionQuery.fill("Search sent prompts");
  };
  const unavailable = async () => {
    await open();
    assert.equal(await action.count(), 0);
    await palette.getByText("No matching commands", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "hidden" });
  };
  await prompt.focus();
  await unavailable();
  await chooseModel(page);
  for (const text of ["Earlier release plan", "Later review request"]) {
    await prompt.fill(text); await prompt.press("Enter");
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" finished");
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
  }
  const draft = "Preserve my unfinished draft";
  await prompt.fill(draft);
  await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Draft attachment") });
  const attachment = page.locator("#selected").getByText("draft.txt", { exact: true });
  await attachment.waitFor();
  await prompt.evaluate(node => node.setSelectionRange(3, 9, "backward"));
  const transcript = page.locator(".answer-actions button").first();
  await transcript.focus();
  await open();
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  assert.ok(await transcript.evaluate(node => document.activeElement === node));
  await open();
  await action.waitFor();
  await page.keyboard.down("Enter");
  await recall.waitFor();
  await page.keyboard.down("Enter");
  assert.ok(await recall.isVisible(), "Holding palette Enter cannot accept the first recalled prompt");
  assert.equal(await prompt.inputValue(), draft);
  await page.keyboard.up("Enter");
  assert.ok(await palette.isHidden());
  assert.ok(await query.evaluate(node => document.activeElement === node));
  await query.fill("release");
  await query.press("Escape");
  await recall.waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    [draft, 3, 9, "backward"]);
  assert.ok(await attachment.isVisible());
  await transcript.focus(); await open(); await action.click();
  await query.fill("release"); await query.press("Enter");
  await recall.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Earlier release plan");
  assert.ok(await attachment.isVisible());
  await prompt.press("Control+z");
  assert.equal(await prompt.inputValue(), draft);

  // The real Files full-view transition removes composer availability while
  // an offered command still exists. Its captured row must not bypass it.
  await page.getByRole("button", { name: "Open file draft.txt", exact: true }).click();
  await page.locator("#file-source").focus(); await open(); await action.waitFor();
  const offered = await action.evaluateHandle(node => node.onclick);
  await page.locator("#files-full-view").evaluate(node => node.click());
  await offered.evaluate(run => run());
  assert.ok(await recall.isHidden());
  assert.equal(await action.count(), 0);
  assert.equal(await prompt.inputValue(), draft);
  await page.keyboard.press("Escape"); await palette.waitFor({ state: "hidden" });
  assert.equal(await prompt.evaluate(node => document.activeElement === node), false);
  await unavailable();
  await page.locator("#files-full-view").click();
  await page.keyboard.press("Control+Alt+b");

  // A background chat transition must invalidate the old chat-specific ID.
  await prompt.focus(); await open(); await action.waitFor();
  const stale = await action.evaluateHandle(node => node.onclick);
  await page.locator("#create").evaluate(node => node.click());
  await stale.evaluate(run => run());
  assert.ok(await recall.isHidden());
  assert.equal(await action.count(), 0);
  assert.equal(await prompt.inputValue(), "");
  await page.keyboard.press("Escape"); await palette.waitFor({ state: "hidden" });
  await prompt.fill("Other chat draft");
  await unavailable();
  assert.equal(await prompt.inputValue(), "Other chat draft");
  await page.locator("nav .chat").filter({ hasText: "Earlier release plan" }).click();
  assert.equal(await prompt.inputValue(), draft);
  assert.ok(await attachment.isVisible());

  // Editing a queued message keeps recall unavailable through the same opener.
  await page.locator("#selected").getByRole("button", { name: "Remove attachment" }).click();
  await prompt.fill("Working turn"); await prompt.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await prompt.fill("Queued draft"); await prompt.press("Control+Enter");
  await prompt.press("ArrowUp");
  assert.equal(await prompt.inputValue(), "Queued draft");
  assert.ok(await page.getByRole("button", { name: "Save queued message", exact: true }).isVisible());
  await unavailable();
  assert.equal(await prompt.inputValue(), "Queued draft");
  assert.equal(fixture.exchanges.length, 3);
  assert.deepEqual(commands.filter(command => ["ask", "askQueued", "steer", "decide", "stop"].includes(command.kind)).map(command => command.kind),
    ["ask", "ask", "ask"]);
  await desktop.close(true);
});
