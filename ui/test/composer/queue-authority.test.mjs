import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

async function eventually(check) {
  for (let i = 0; i < 160; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  assert.ok(check(), "Expected authoritative socket outcome");
}

for (const steering of [false, true]) for (const first of [false, true]) {
  test(`${steering ? "Steer" : "AskQueued"} ${first ? "before" : "after"} editor handoff preserves consumption authority`, {
    skip: process.platform !== "win32", timeout: 45000,
  }, async t => {
    const { fixture, launch } = await session(t);
    const desktop = await launch(), page = desktop.page;
    const events = [], commands = [];
    let hello, originalServer, url, saved;
    await page.routeWebSocket("**/socket", client => {
      const server = client.connectToServer();
      if (!originalServer) { originalServer = server; url = client.url(); }
      client.onMessage(frame => {
        const command = JSON.parse(frame);
        commands.push(command);
        if (command.token && !hello) hello = command;
        if (command.kind === "remember" && command.drafts.queuedDrafts.length) saved = command.drafts.queuedDrafts[0];
        server.send(frame);
      });
      server.onMessage(frame => { events.push(JSON.parse(frame)); client.send(frame); });
    });
    await page.reload(); await chooseModel(page);
    await page.locator("#prompt").fill("Authority baseline"); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    const input = commands.find(command => command.kind === "ask");
    await page.locator("#prompt").fill("Consume this exact queue identity");
    await page.locator("#prompt").press("Control+Enter");
    await eventually(() => saved?.rows.length === 1);
    const row = saved.rows[0].message;
    await page.locator("#follow-ups").getByRole("button", { name: "Pause queue", exact: true }).click();
    if (!steering) { fixture.finish(" first"); await page.locator(".answer-actions").last().waitFor(); }
    const command = steering
      ? { kind: "steer", key: { thread: input.thread, id: input.id }, request: row.id, text: row.text }
      : { kind: "askQueued", input: { ...input, kind: undefined, id: row.id, prompt: row.text }, remaining: { text: "", queue: [] } };
    async function issue() {
      originalServer.send(JSON.stringify(command));
      originalServer.send(JSON.stringify({ kind: "listFolder", id: "authority-barrier", project: "missing", path: "/project" }));
      await eventually(() => events.some(event => event.kind === "folder" && event.id === "authority-barrier"));
    }
    if (first) await issue();
    // A second authenticated same-origin window claims the existing editor
    // lease. Its recovery socket never issues inference, approval or Stop.
    await page.evaluate(({ url, hello }) => new Promise((resolve, reject) => {
      const socket = new WebSocket(url); window.authoritySocket = socket;
      socket.onopen = () => socket.send(JSON.stringify({ ...hello, recover: [], history: false }));
      socket.onerror = () => reject(new Error("Authority socket did not connect"));
      socket.onmessage = ({ data }) => { if (JSON.parse(data).kind === "ready") resolve(); };
    }), { url, hello });
    if (!first) await issue();
    if (!first) {
      await eventually(() => events.some(event => steering
        ? event.kind === "steerRejected" && event.request === row.id
        : event.kind === "turn" && event.key.id === row.id && event.event.kind === "failed"));
      const rejection = events.find(event => steering ? event.kind === "steerRejected" && event.request === row.id
        : event.kind === "turn" && event.key.id === row.id && event.event.kind === "failed");
      assert.match(steering ? rejection.message : rejection.event.message, /Another window owns/);
      assert.equal(fixture.exchanges.length, 1);
    }
    if (steering) {
      fixture.finish(" baseline done");
      if (first) {
        await eventually(() => events.some(event => event.kind === "turn" && event.event.kind === "steered" && event.event.request === row.id));
        await eventually(() => fixture.exchanges.length === 2);
      }
    } else if (first) await eventually(() => fixture.exchanges.length === 2);
    if (first) fixture.finish(" authorized completion");
    await page.evaluate(() => window.authoritySocket.close());
    assert.equal(fixture.exchanges.length, first ? 2 : 1);
    if (steering) assert.equal(events.filter(event => event.kind === "turn" && event.event.kind === "steered" && event.event.request === row.id).length, first ? 1 : 0);
    await desktop.close(true);
  });
}
