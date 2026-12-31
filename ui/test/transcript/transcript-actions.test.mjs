import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("search and copy stay read-only during approval and restore only completed public source", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  const commands = [], approvals = [];
  const consequential = () => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
  const observe = async view => {
    await view.routeWebSocket("**/socket", client => {
      const server = client.connectToServer();
      client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
      server.onMessage(frame => {
        const message = JSON.parse(frame);
        if (message.kind === "turn" && message.event.kind === "permission") approvals.push(message);
        // A preview is explicitly provisional, even if it differs from the final answer.
        if (message.kind === "turn" && message.event.kind === "preview") {
          message.event.text = "PROVISIONAL-ONLY-MARKER";
          client.send(JSON.stringify(message));
        } else client.send(frame);
      });
    });
    await view.reload();
    await view.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async text => { window.copiedTurn = text; } }, configurable: true,
      });
    });
  };
  const search = async query => {
    await page.locator("#prompt").click();
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search chats" }).fill(query);
    return page.locator("#results").getByRole("option");
  };
  await observe(page);
  await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "source-only.txt", mimeType: "text/plain", buffer: Buffer.from("PRIVATE-ATTACHMENT-BYTES") });
  await page.locator("#prompt").fill("Summarize the public plan");
  await page.locator("#send").click();
  await page.locator("article").first().getByText("PROVISIONAL-ONLY-MARKER", { exact: true }).waitFor();
  const previewCommands = consequential().length;
  assert.equal(await (await search("PROVISIONAL-ONLY-MARKER")).count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(consequential().length, previewCommands);
  fixture.finish(" final durable lighthouse");
  const first = page.locator("article").first();
  await first.getByRole("button", { name: "Copy turn as Markdown", exact: true }).waitFor();

  await page.locator("#source").setInputFiles({ name: "pending.txt", mimeType: "text/plain", buffer: Buffer.from("PENDING-PRIVATE-BYTES") });
  fixture.requestCommands({ path: "/pending.txt" });
  await page.locator("#prompt").fill("Read the pending attachment");
  await page.locator("#send").click();
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  const identity = { key: approvals.at(-1).key, request: approvals.at(-1).event.request };
  const before = consequential().length, exchanges = fixture.exchanges.length;
  await page.locator("#prompt").fill("Keep this later draft");
  for (const excluded of ["PROVISIONAL-ONLY-MARKER", "PRIVATE-ATTACHMENT-BYTES", "PENDING-PRIVATE-BYTES"]) {
    assert.equal(await (await search(excluded)).count(), 0);
    await page.keyboard.press("Escape");
  }
  const result = await search("durable lighthouse");
  assert.equal(await result.count(), 1);
  await result.click();
  assert.equal(await page.locator("#prompt").inputValue(), "Keep this later draft");
  await first.hover();
  await first.getByRole("button", { name: "Copy turn as Markdown", exact: true }).click();
  await first.getByRole("button", { name: "Copied", exact: true }).waitFor();
  const copied = await page.evaluate(() => window.copiedTurn);
  assert.match(copied, /Summarize the public plan/);
  assert.match(copied, /source-only\.txt/);
  assert.match(copied, /Hello final durable lighthouse/);
  assert.doesNotMatch(copied, /PRIVATE-ATTACHMENT-BYTES|PENDING-PRIVATE-BYTES|PROVISIONAL-ONLY-MARKER|Read the pending attachment|Keep this later draft|Allow once|Deny/);
  assert.equal(consequential().length, before);
  assert.equal(fixture.exchanges.length, exchanges);
  assert.deepEqual({ key: approvals.at(-1).key, request: approvals.at(-1).event.request }, identity);
  assert.equal(await approval.getByRole("button", { name: "Deny", exact: true }).isEnabled(), true);
  await desktop.close(true);

  desktop = await launch(); page = desktop.page;
  await observe(page);
  await page.waitForFunction(() => document.querySelectorAll("nav .chat").length === 1
    && document.querySelector("#connection")?.textContent === "");
  const coldCommands = consequential().length;
  const coldResult = await search("durable lighthouse");
  assert.equal(await coldResult.count(), 1);
  await coldResult.click();
  const restored = page.locator("article").first();
  await restored.hover();
  await restored.getByRole("button", { name: "Copy turn as Markdown", exact: true }).click();
  await restored.getByRole("button", { name: "Copied", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedTurn), copied);
  assert.equal(consequential().length, coldCommands);
  assert.equal(fixture.exchanges.length, exchanges);
  assert.equal(await page.locator(".approval button").count(), 0);
  await desktop.close(true);
});
