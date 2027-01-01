import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("Activity search and filters preserve live focus, global unread scope, drafts and exact reviews", {
  skip: process.platform !== "win32", timeout: 80000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], permissions = [];
  let latestRead, markRead;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    markRead = thread => {
      const state = latestRead.states.find(state => state.thread === thread && state.kind === "available");
      assert.ok(state);
      server.send(JSON.stringify({ kind: "setReadState", request: crypto.randomUUID(), thread,
        expected: state.revision, operation: "read" }));
    };
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "ready") latestRead = event.readStates;
      if (event.kind === "readStates") latestRead = event.snapshot;
      if (event.kind === "turn" && event.event.kind === "permission") permissions.push(event);
      client.send(frame);
    });
  });
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), panel = page.locator("#activity-overview");
  const query = panel.getByRole("searchbox", { name: "Search activity" });
  const filter = panel.getByRole("combobox", { name: "Show", exact: true });
  const row = title => panel.locator("li button").filter({ hasText: title });
  const focused = locator => locator.evaluate(node => document.activeElement === node);
  const open = async () => { await prompt.focus(); await page.keyboard.press("Control+Alt+u"); await panel.waitFor(); };
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Original attachment") });
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  await prompt.fill("A needs review"); await page.locator("#send").click();
  await page.locator(".approval").getByText("/review.txt", { exact: true }).waitFor();
  for (const title of ["B running", "C running"]) {
    await page.locator("#create").click(); await chooseModel(page);
    await prompt.fill(title); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    await prompt.fill(title[0] + " saved follow-up");
  }
  await open(); assert.equal(await focused(query), true);
  await row("C running").focus();
  fixture.finish(" C done", undefined, "stop", fixture.exchanges[2]);
  await row("C running").getByText("Completed · Unread", { exact: true }).waitFor();
  assert.equal(await focused(row("C running")), true, "An open modal prevents automatic reading and preserves row focus");
  markRead(commands.find(command => command.kind === "ask" && command.prompt === "C running").thread);
  await row("C running").waitFor({ state: "detached" });
  assert.equal(await focused(row("B running")), true, "Removing the last focused row selects its previous neighbor");
  fixture.finish(" B done", undefined, "stop", fixture.exchanges[1]);
  await row("B running").getByText("Completed · Unread", { exact: true }).waitFor();
  assert.equal(await focused(row("B running")), true, "A live status update preserves the same focused chat");
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "C saved follow-up");
  assert.equal(await focused(prompt), true);

  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
  await page.locator("#create").click(); await prompt.fill("Keep this draft");
  await open(); await filter.selectOption("unread"); await query.fill(" B RUNNING ");
  await row("B running").waitFor(); assert.equal(await panel.locator("li").count(), 1);
  await panel.getByRole("button", { name: "Mark all chats as read", exact: true }).click();
  await panel.getByText("No chats match this search and filter.", { exact: true }).waitFor();
  assert.equal(await page.locator("nav .chat.unread").count(), 0, "Global read includes the filtered-out C chat");
  assert.equal(await query.inputValue(), " B RUNNING "); assert.equal(await filter.inputValue(), "unread");
  await filter.selectOption("approval"); await query.fill("not a title");
  await panel.getByText("No chats match this search and filter.", { exact: true }).waitFor();
  await query.fill("a NEEDS"); await row("A needs review").waitFor();
  assert.equal(await page.locator("#activity-count").innerText(), "1");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT, scale: "css" });
  await query.dispatchEvent("compositionstart");
  await page.keyboard.press("ArrowDown"); assert.equal(await focused(query), true);
  await page.keyboard.press("Escape"); assert.equal(await panel.isVisible(), true);
  await query.dispatchEvent("compositionend");
  await query.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  assert.equal(await panel.isVisible(), true);
  await page.keyboard.press("Enter"); assert.equal(await panel.isVisible(), true, "Typing a query alone does not select a chat");
  await page.keyboard.press("ArrowDown"); assert.equal(await focused(row("A needs review")), true);
  await page.keyboard.press("Control+Enter"); assert.equal(await panel.isVisible(), true);
  await row("A needs review").dispatchEvent("keydown", { key: "Enter", repeat: true });
  assert.equal(await panel.isVisible(), true);
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Keep this draft"); assert.equal(await focused(prompt), true);
  assert.equal(commands.filter(command => command.kind === "decide").length, 0);

  await page.locator("nav .chat").filter({ hasText: "B running" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
  await open(); await query.fill(""); await filter.selectOption("unread");
  await query.focus(); await page.keyboard.press("ArrowDown");
  assert.equal(await focused(row("B running")), true);
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await panel.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "B saved follow-up");
  assert.equal(fixture.exchanges.length, 3, "Held Enter after navigation never sends the restored draft");

  await open(); await filter.selectOption("approval"); await query.fill("A needs");
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
  await panel.waitFor({ state: "hidden" });
  assert.equal(await focused(page.locator(".approval")), true);
  assert.equal(commands.filter(command => command.kind === "decide").length, 0);
  await page.locator(".approval").getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const decision = commands.find(command => command.kind === "decide");
  assert.deepEqual(decision.key, permissions[0].key); assert.equal(decision.request, permissions[0].event.request);
  fixture.finish(" denied"); await page.locator(".answer").last().getByText("Hello denied", { exact: true }).waitFor();
  await open();
  await panel.getByText("You’re all caught up. Running chats and unread results appear here.", { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 758 });
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
  await page.keyboard.press("Escape"); await panel.waitFor({ state: "hidden" });
  assert.equal(await focused(prompt), true);
  await desktop.close(true);
});
