// Explicit local provider verification; excluded from default fixture/live runs.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { before, test } from "node:test";
import { liveSession } from "../desktop.mjs";
import { discoverLiveModel, parseLiveArgs, readPrompt } from "./live-model.mjs";
import { waitForTurn } from "./live-progress.mjs";

const config = parseLiveArgs(process.argv.slice(2),
  "Run locally with node ui/test/live/live-chat-instructions.mjs [<exact-model>] [--select]");
let model = config.model;
if (!model) before(async t => {
  const { launch } = await liveSession(t);
  model = await discoverLiveModel(launch);
});

async function apply(page, text) {
  await page.getByTitle("Chat instructions", { exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Chat instructions", exact: true });
  await panel.getByRole("textbox", { name: "Instructions", exact: true }).fill(text);
  await panel.getByRole("button", { name: "Apply", exact: true }).click();
}

for (const deny of [false, true]) test(deny ? "captured guidance survives a denied Read" : "captured guidance survives an ordinary Read", {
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
  const secret = "READ-" + randomBytes(5).toString("hex");
  const marker = "GUIDANCE-" + randomBytes(5).toString("hex");
  const later = "LATER-" + randomBytes(5).toString("hex");
  const captured = `Keep the final answer brief. End it with the exact marker ${marker}.`;
  await apply(page, captured);
  await page.locator("#source").setInputFiles({ name: "sample.txt", mimeType: "text/plain",
    buffer: Buffer.from(secret + "\n" + "Sample row\n".repeat(7000)) });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  await page.locator("#prompt").fill(readPrompt(model, { path: "/sample.txt", offset: 1, limit: 1 }, deny
    ? "If access is denied, say DENIED. Do not retry or use another tool. Follow the chat's closing-marker instruction."
    : "Return the first line exactly, followed by the chat's closing marker. Do not use another tool."));
  await page.locator("#send").click();
  await waitForTurn(page, events, 0);
  const request = events.find(event => event.kind === "permission");
  assert.ok(request); assert.equal(request.action, "files.read"); assert.equal(request.target, "/sample.txt");
  await apply(page, `End future answers with ${later}.`);
  const disclosure = page.locator(".captured-chat-instructions");
  await disclosure.locator("summary").click();
  assert.equal(await disclosure.locator("pre").textContent(), captured);
  await page.getByRole("region", { name: "Permission requested · Read", exact: true })
    .getByRole("button", { name: deny ? "Deny" : "Allow once", exact: true }).click();
  await waitForTurn(page, events, 1);
  assert.equal(decisions.length, 1); assert.equal(decisions[0].decision, deny ? "deny" : "once");
  assert.equal(events.filter(event => event.kind === "permission").length, 1);
  assert.equal(events.find(event => event.kind === "output")?.outcome, deny ? "declined" : "completed");
  assert.equal(asks.length, 1); assert.equal(asks[0].chatInstructions, captured); assert.equal(asks[0].model, model);
  assert.ok(events.findLast(event => event.kind === "answer" && !event.partial), "Expected a completed answer");
  const answer = await page.locator(".answer").last().innerText();
  assert.ok(answer.includes(marker), "The final tool-followup answer should follow captured guidance");
  assert.equal(answer.includes(later), false, "A changed future preference must not enter the running turn");
  if (deny) { assert.match(answer, /DENIED/i); assert.equal(answer.includes(secret), false); }
  else assert.ok(answer.includes(secret));
  assert.equal(events.filter(event => event.kind === "toolStarted").length, 1);
  await apply(page, "");
  assert.equal(await page.locator("#chat-instructions-value").textContent(), "None");
  assert.equal(await disclosure.locator("pre").textContent(), captured);
  await desktop.close(true);
});
