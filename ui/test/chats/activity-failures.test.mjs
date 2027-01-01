import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("Unread failures preserve scope, focus, drafts and explicit navigation", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], held = [];
  let holdRead = false, drop, release, latestRead, markRead, missing;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    drop = () => Promise.all([client.close(), server.close()]);
    markRead = (thread, operation = "read") => {
      const state = latestRead.states.find(state => state.thread === thread && state.kind === "available");
      assert.ok(state);
      server.send(JSON.stringify({ kind: "setReadState", request: crypto.randomUUID(), thread,
        expected: state.revision, operation }));
    };
    release = () => { holdRead = false; for (const frame of held.splice(0)) client.send(frame); };
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "resumed" && event.key.thread === missing?.thread && event.key.id === missing.id) {
        client.send(JSON.stringify({ ...event, restore: null, resume: null }));
        return;
      }
      if (event.kind === "ready") latestRead = event.readStates;
      if (event.kind === "readStates") latestRead = event.snapshot;
      if (holdRead && ["readStates", "readStateResult"].includes(event.kind)) held.push(frame);
      else client.send(frame);
    });
  });
  await page.reload();
  await page.evaluate(async () => {
    const original = window.fetch;
    let intercepted = 0;
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      intercepted++;
      return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), {
        headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
      }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (intercepted !== 1) throw Error("Save interception failed; native gestures are unsafe");
  });
  await chooseModel(page);
  const prompt = page.locator("#prompt"), panel = page.locator("#activity-overview");
  const query = panel.getByRole("searchbox", { name: "Search activity" });
  const filter = panel.getByRole("combobox", { name: "Show", exact: true });
  const row = title => panel.locator("li button").filter({ hasText: title });
  const focused = locator => locator.evaluate(node => node === document.activeElement);
  const open = async () => { await prompt.focus(); await page.keyboard.press("Control+Alt+u"); await panel.waitFor(); };
  const close = async () => { await page.keyboard.press("Escape"); await panel.waitFor({ state: "hidden" }); };
  for (const title of ["First failure", "Second failure", "Completed result", "Uncertain request"]) {
    if (title !== "First failure") await page.locator("#create").click();
    await chooseModel(page); await prompt.fill(title); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    await prompt.fill(title + " draft");
  }
  await page.locator("#create").click(); await prompt.fill("Keep this draft");
  const draftChat = await page.locator('nav .chat[aria-current="page"]').elementHandle();
  await page.locator("#source").setInputFiles({ name: "keep.txt", mimeType: "text/plain", buffer: Buffer.from("Keep this attachment") });
  fixture.exchanges[0].res.destroy(); fixture.exchanges[1].res.destroy();
  fixture.finish(" done", undefined, "stop", fixture.exchanges[2]);
  await page.waitForFunction(() => document.querySelectorAll("nav .chat.unread").length === 3);
  await open(); await filter.selectOption("failures");
  await row("First failure").getByText("Failed · Unread", { exact: true }).waitFor();
  await row("Second failure").waitFor(); assert.equal(await panel.locator("li").count(), 2);
  await panel.getByText("Mark all chats as read includes chats hidden by the search and filter.", { exact: true }).waitFor();
  await query.fill(" SECOND "); assert.equal(await panel.locator("li").count(), 1);
  await query.fill("missing"); await panel.getByText("No unread failed or interrupted chats match this search.", { exact: true }).waitFor();
  await close(); assert.equal(await prompt.inputValue(), "Keep this draft"); assert.ok(await focused(prompt));
  assert.ok(await page.locator("#selected").getByText("keep.txt", { exact: true }).isVisible());
  await open(); assert.equal(await filter.inputValue(), "failures"); assert.equal(await query.inputValue(), "missing");
  await query.fill("");
  assert.deepEqual(await panel.locator("li strong").allTextContents(), ["First failure", "Second failure"]);
  if (process.env.ASSISTANT_ACTIVITY_CAPTURES) {
    const directory = process.env.ASSISTANT_ACTIVITY_CAPTURES; await mkdir(directory, { recursive: true });
    for (const theme of ["light", "dark"]) {
      await close(); await page.keyboard.press("Control+,");
      await page.getByRole("button", { name: "Appearance", exact: true }).click();
      await page.locator("#settings-theme").selectOption(theme); await page.keyboard.press("Escape");
      await page.locator("#settings").waitFor({ state: "hidden" });
      assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
      for (const width of [1121, 390]) {
        await page.setViewportSize({ width, height: 758 }); await open();
        assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
        await page.screenshot({ path: join(directory, `activity-failures-${theme}-${width}.png`), scale: "css" });
        await close();
      }
      await open();
    }
  }
  await page.setViewportSize({ width: 1121, height: 758 });
  // A confirmed read projection removes the focused final row without
  // navigating away; clamp its old index to the remaining row.
  const second = commands.find(command => command.kind === "ask" && command.prompt === "Second failure");
  assert.ok(second); assert.ok(latestRead);
  await row("Second failure").focus();
  markRead(second.thread);
  await row("Second failure").waitFor({ state: "detached" });
  assert.ok(await focused(row("First failure")));
  assert.equal(await prompt.inputValue(), "Keep this draft");
  // Hold the real global read acknowledgment so focus can remain on a row
  // when its authoritative unread state disappears.
  holdRead = true;
  await panel.getByRole("button", { name: "Mark all chats as read", exact: true }).click();
  await row("First failure").focus();
  for (let i = 0; i < 100 && !held.length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(held.length); release();
  await panel.getByText("No unread failed or interrupted chats.", { exact: true }).waitFor();
  assert.ok(await focused(query));
  assert.equal(await page.locator("nav .chat.unread").count(), 0, "Global read includes the hidden completed result");
  await close();
  const uncertain = commands.find(command => command.kind === "ask" && command.prompt === "Uncertain request");
  assert.ok(uncertain);
  markRead(uncertain.thread, "unread");
  await page.waitForFunction(() => [...document.querySelectorAll("nav .chat")]
    .some(node => node.textContent === "Uncertain request" && node.classList.contains("unread")));
  await open(); await panel.getByText("No unread failed or interrupted chats.", { exact: true }).waitFor();
  // A missing resumed turn is a typed interruption, unlike an active recovery.
  missing = { thread: uncertain.thread, id: uncertain.id };
  await drop();
  await row("Uncertain request").getByText("Interrupted · Unread", { exact: true }).waitFor();
  assert.ok(await focused(query), "Arriving results do not select a chat or steal focus");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await panel.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Uncertain request draft");
  assert.equal(fixture.exchanges.length, 4);
  assert.equal(commands.filter(command => command.kind === "ask").length, 4);
  assert.equal(commands.filter(command => command.kind === "decide").length, 0);
  await draftChat.click();
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.ok(await page.locator("#selected").getByText("keep.txt", { exact: true }).isVisible());
  await desktop.close(true);
});
