import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
async function capture(page, commands, recovered) {
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { const command = JSON.parse(frame); commands.push(command); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (recovered && event.kind === "ready") {
        event.drafts.queuedDrafts = [recovered];
        event.queuedDraftRecovery = recovered.rows.map(row => ({ thread: recovered.thread, submission: row.message.id, state: "used" }));
        client.send(JSON.stringify(event)); return;
      }
      // Synthetic missing-public-input case; the real used identity is retained.
      if (recovered && event.kind === "history" && event.turn.input.id === recovered.rows[0].message.id) return;
      client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
}
const asks = commands => commands.filter(command => command.kind === "ask" || command.kind === "askQueued");
async function queueText(page, text) { await page.locator("#prompt").fill(text); await page.locator("#prompt").press("Control+Enter"); }

test("waiting plaintext survives idle restart paused and a stale consumed row never replays", options, async t => {
  const { profile, fixture, launch } = await session(t), commands = [];
  const path = join(profile, "state", "drafts.json");
  let desktop = await launch(), page = desktop.page;
  await capture(page, commands); await chooseModel(page);
  await page.locator("#prompt").fill("Durable queue conversation"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await queueText(page, "First retained instruction"); await queueText(page, "Second retained instruction");
  await page.locator("#follow-ups").getByRole("button", { name: "Pause queue", exact: true }).click();
  fixture.finish(" baseline"); await page.locator(".answer-actions").last().waitFor();
  await desktop.close(true);
  const saved = JSON.parse(await readFile(path, "utf8")).queuedDrafts[0];
  assert.deepEqual(saved.rows.map(row => row.message.text), ["First retained instruction", "Second retained instruction"]);
  assert.equal(fixture.exchanges.length, 1);
  desktop = await launch(); page = desktop.page; await capture(page, commands);
  await page.locator("nav .chat").filter({ hasText: "Durable queue conversation" }).click();
  const queue = page.locator("#follow-ups");
  await queue.getByText("Queue paused", { exact: true }).waitFor();
  assert.equal(await queue.getByRole("listitem").count(), 2);
  assert.equal(fixture.exchanges.length, 1);
  await queue.getByRole("button", { name: "Resume", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(asks(commands).at(-1).input.id, saved.rows[0].message.id);
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  fixture.finish(" retained"); await page.locator(".answer").last().getByText("Hello retained", { exact: true }).waitFor();
  await desktop.close(true);
  const state = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ ...state, queuedDrafts: [saved] }));
  desktop = await launch(); page = desktop.page;
  await page.locator("nav .chat").filter({ hasText: "Durable queue conversation" }).click();
  await page.locator("#follow-ups").getByText("Queue paused", { exact: true }).waitFor();
  assert.equal(await page.locator("#follow-ups li").count(), 1);
  assert.match(await page.locator("#follow-ups li").innerText(), /Second retained instruction/);
  assert.equal(await page.locator("#follow-ups .idle-draft").count(), 0);
  assert.equal(fixture.exchanges.length, 2, "cold history consumes exact saved ID without new work");
  await desktop.close(true);
});

test("used queued identity without public input stays visible until explicit fresh use", options, async t => {
  const { fixture, launch } = await session(t), commands = [];
  const desktop = await launch(), page = desktop.page;
  await capture(page, commands); await chooseModel(page);
  await page.locator("#prompt").fill("Visible queue recovery chat"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await queueText(page, "Uncertain queued <literal> message");
  fixture.finish(" initial");
  for (let i = 0; fixture.exchanges.length < 2 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(fixture.exchanges.length, 2);
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const sent = asks(commands).at(-1).input;
  assert.ok(sent, "completion should dispatch the queued row");
  fixture.finish(" queued"); await page.locator(".answer").last().getByText("Hello queued", { exact: true }).waitFor();
  const saved = { thread: sent.thread, rows: [{ message: { id: sent.id, text: sent.prompt, plugins: sent.plugins }, reference: true }] };
  await capture(page, commands, saved);
  await page.locator("nav .chat").filter({ hasText: "Visible queue recovery chat" }).click();
  const reference = page.locator("#follow-ups .idle-draft");
  await reference.getByText(/Saved queued message needs review/).waitFor();
  assert.equal(await page.locator("#prompt").inputValue(), "");
  assert.equal(fixture.exchanges.length, 2);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.copiedQueue = text; } } }));
  await reference.getByRole("button", { name: "Copy saved queued message", exact: true }).click();
  assert.equal(await page.evaluate(() => window.copiedQueue), sent.prompt);
  await page.locator("#prompt").fill("Newer composer");
  const use = reference.getByRole("button", { name: "Use as new message", exact: true });
  assert.ok(await use.isDisabled());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.setViewportSize({ width: 620, height: 760 });
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "queued-reference-narrow.png"), scale: "css" });
  }
  await page.locator("#prompt").fill("");
  await use.click(); await reference.waitFor({ state: "detached" });
  assert.equal(await page.locator("#prompt").inputValue(), sent.prompt);
  assert.equal(fixture.exchanges.length, 2);
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.notEqual(asks(commands).at(-1).id, sent.id);
  fixture.finish(" explicit"); await page.locator(".answer").last().getByText("Hello explicit", { exact: true }).waitFor();
  await desktop.close(true);
});

test("Stop preserves waiting plaintext through restart and only explicit Resume dispatches it", options, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  await chooseModel(page);
  await page.locator("#prompt").fill("Stop with waiting work"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await queueText(page, "Wait after Stop");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).first().waitFor();
  await page.locator("#follow-ups").getByText(/Queue paused/).waitFor();
  await desktop.close(true);
  desktop = await launch(); page = desktop.page;
  await page.locator("nav .chat").filter({ hasText: "Stop with waiting work" }).click();
  const queue = page.locator("#follow-ups");
  await queue.getByText("Queue paused", { exact: true }).waitFor();
  assert.equal(await queue.getByRole("listitem").count(), 1);
  assert.equal(fixture.exchanges.length, 1);
  await queue.getByRole("button", { name: "Resume", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  fixture.finish(" resumed"); await page.locator(".answer").last().getByText("Hello resumed", { exact: true }).waitFor();
  await desktop.close(true);
});
