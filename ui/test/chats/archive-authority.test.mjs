import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

for (const reviewing of [false, true]) test(`Archive refuses ${reviewing ? "pending approval" : "streaming work"} without interrupting its turn`, {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  let remote, input;
  const results = [], permissions = [], resolutions = [], outputs = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    remote = server;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "ask") input = command;
      server.send(frame);
    });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      // Policy requests are injected by this test, not by the Archive UI.
      // Consume their replies here so the original active UI stays untouched.
      if (wire.kind === "archiveResult") { results.push(wire); return; }
      if (wire.kind === "turn") {
        if (wire.event.kind === "permission") permissions.push(wire.event);
        if (wire.event.kind === "permissionResolved") resolutions.push(wire.event);
        if (wire.event.kind === "output") outputs.push(wire.event);
      }
      client.send(frame);
    });
  });
  await page.reload();
  await chooseModel(page);
  if (reviewing) fixture.requestCommands({ path: "/never-approved.txt" });
  await page.locator("#prompt").fill("Keep this request visible");
  await page.locator("#send").click();
  if (reviewing) await page.getByRole("button", { name: "Allow once", exact: true }).waitFor();
  else await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const review = permissions.at(-1);
  for (const archived of [true, false]) {
    remote.send(JSON.stringify({ kind: "setArchive", thread: input.thread, archived }));
    await assertEventually(() => results.length === (archived ? 1 : 2));
    const result = results.at(-1);
    assert.equal(result.thread, input.thread);
    assert.equal(result.archived, archived);
    assert.match(result.error, /Wait for this reply or stop it/);
    assert.equal(fixture.exchanges.length, 1);
    assert.equal(await page.getByRole("button", { name: "Stop", exact: true }).count(), 1);
  }
  if (reviewing) {
    assert.equal(permissions.length, 1, "archive attempts do not replace the pending review");
    assert.equal(resolutions.length, 0);
    await page.getByRole("button", { name: "Deny", exact: true }).click();
    await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
    assert.equal(resolutions.length, 1);
    assert.equal(resolutions[0].step, review.step);
    assert.equal(resolutions[0].request, review.request);
    assert.equal(outputs.length, 1);
    assert.equal(outputs[0].outcome, "declined", "the original exact review stays authoritative");
    assert.equal(fixture.exchanges.length, 2);
  }
  fixture.finish(" completed");
  await page.locator(".answer").getByText("Hello completed", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Copy", exact: true }).waitFor();
  assert.equal(await page.getByText("Stopped", { exact: true }).count(), 0);
  assert.equal(await page.locator("nav .chat").count(), 1);
  await desktop.close(true);
});

async function assertEventually(check) {
  for (let attempts = 0; attempts < 100; attempts++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.ok(check(), "Expected the matching archive response");
}
