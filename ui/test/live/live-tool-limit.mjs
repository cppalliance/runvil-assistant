// Explicit local provider check; never included in fixture CI or the default live runner.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { before, test } from "node:test";
import { liveSession } from "../desktop.mjs";
import { discoverLiveModel, parseLiveArgs, readPrompt } from "./live-model.mjs";
import { waitForTurn } from "./live-progress.mjs";

const config = parseLiveArgs(process.argv.slice(2),
  "Run locally with node ui/test/live/live-tool-limit.mjs [<exact-model>] [--select]");
let model = config.model;
const maxToolCalls = 1;
if (!model) before(async t => {
  const { launch } = await liveSession(t);
  model = await discoverLiveModel(launch);
});

for (const deny of [false, true]) test(deny ? "one-call budget with denied tool recovery" : "one-call budget with ordinary tool reply", {
  timeout: 700000,
}, async t => {
  const { launch } = await liveSession(t), desktop = await launch(), { page } = desktop;
  const events = [], asks = [], decisions = [];
  page.on("websocket", socket => {
    socket.on("framesent", ({ payload }) => {
      const command = JSON.parse(String(payload));
      if (command.kind === "ask") asks.push(command);
      if (command.kind === "decide") decisions.push(command);
    });
    socket.on("framereceived", ({ payload }) => {
      const wire = JSON.parse(String(payload)); events.push(wire.kind === "turn" ? wire.event : wire);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#model-name")?.textContent
    && document.querySelector("#connection")?.textContent === "");
  if (config.select && await page.locator("#model-name").textContent() !== model) {
    await page.getByTitle("Select model").click();
    await page.getByRole("textbox", { name: "Runvil model" }).fill(model);
    await page.getByRole("button", { name: "Use model" }).click();
  }
  assert.equal(await page.locator("#model-name").textContent(), model);
  await page.getByTitle("Tool calls", { exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Tool calls per turn", exact: true });
  await panel.getByRole("checkbox").uncheck();
  await panel.getByRole("textbox", { name: "Maximum calls", exact: true }).fill(String(maxToolCalls));
  await panel.getByRole("button", { name: "Apply", exact: true }).click();
  const secret = "CAP-" + randomBytes(5).toString("hex");
  await page.locator("#source").setInputFiles({ name: "sample.txt", mimeType: "text/plain",
    buffer: Buffer.from(secret + "\n" + "Sample row\n".repeat(7000)) });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  await page.locator("#prompt").fill(deny
    ? readPrompt(model, { path: "/sample.txt", offset: 1, limit: 1 }, "If access is denied, reply DENIED. Do not retry or use another tool.")
    : readPrompt(model, { path: "/sample.txt", offset: 1, limit: 1 }, "Return the first line exactly. Do not use another tool."));
  await page.locator("#send").click();
  await waitForTurn(page, events, 0);
  const request = events.find(event => event.kind === "permission");
  assert.ok(request); assert.equal(request.action, "files.read"); assert.equal(request.target, "/sample.txt");
  if (deny) {
    await page.getByRole("region", { name: "Permission requested · Read", exact: true })
      .getByRole("button", { name: "Deny", exact: true }).click();
    await waitForTurn(page, events, 1);
    assert.equal(decisions.length, 1); assert.equal(decisions[0].decision, "deny");
    assert.equal(events.filter(event => event.kind === "permission").length, 1);
    assert.equal(events.find(event => event.kind === "output")?.outcome, "declined");
  } else {
    await page.getByRole("region", { name: "Permission requested · Read", exact: true })
      .getByRole("button", { name: "Allow once", exact: true }).click();
    await waitForTurn(page, events, 1);
    assert.equal(decisions.length, 1); assert.equal(decisions[0].decision, "once");
    assert.equal(events.filter(event => event.kind === "permission").length, 1);
    assert.equal(events.find(event => event.kind === "output")?.outcome, "completed");
  }
  assert.equal(asks.length, 1); assert.equal(asks[0].maxToolCalls, maxToolCalls); assert.equal(asks[0].maxTokens, null); assert.equal(asks[0].model, model);
  assert.ok(events.findLast(event => event.kind === "answer" && !event.partial), "Expected a completed answer within the explicit cap");
  const answer = await page.locator(".answer").last().innerText();
  if (deny) { assert.match(answer, /DENIED/i); assert.equal(answer.includes(secret), false); }
  else assert.ok(answer.includes(secret));
  assert.equal(events.filter(event => event.kind === "toolStarted").length, 1);
  await desktop.close(true);
});
