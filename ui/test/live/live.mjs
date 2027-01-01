// Run explicitly against the user's configured provider; never part of fixture CI.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { before, test } from "node:test";
import { liveSession } from "../desktop.mjs";
import { discoverLiveModel, parseLiveArgs, readPrompt } from "./live-model.mjs";
import { waitForTurn } from "./live-progress.mjs";

const config = parseLiveArgs(
  process.argv.slice(2),
  "Run locally with npm run test:live --prefix ui -- [<exact-model>] [--select]",
);
let model = config.model;
const select = config.select;

if (!model) {
  before(async t => {
    const { launch } = await liveSession(t);
    model = await discoverLiveModel(launch);
  });
}

for (const [label, decision, approved] of [["Allow once", "once", true], ["Deny", "deny", false],
  ["Allow remaining approvals for this turn", "turn", true]]) {
  test(label + (config.model ? " with " + config.model : ""), { timeout: 700000 }, async t => {
    assert.ok(model, "Expected a resolved live model");
    const { launch } = await liveSession(t);
    const desktop = await launch();
    const { page } = desktop;
    const events = [], asks = [], decisions = [];
    page.on("websocket", socket => {
      socket.on("framesent", ({ payload }) => {
        const command = JSON.parse(String(payload));
        if (command.kind === "ask") asks.push(command);
        if (command.kind === "decide") decisions.push(command);
      });
      socket.on("framereceived", ({ payload }) => {
        const wire = JSON.parse(String(payload));
        events.push(wire.kind === "turn" ? wire.event : wire);
      });
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#model-name")?.textContent
      && document.querySelector("#connection")?.textContent === "");
    if (select && await page.locator("#model-name").textContent() !== model) {
      await page.getByTitle("Select model").click();
      await page.getByRole("textbox", { name: "Runvil model" }).fill(model);
      await page.getByRole("button", { name: "Use model" }).click();
    }
    await page.waitForFunction(expected => document.querySelector("#model-name")?.textContent === expected, model);
    const secret = "RIVER-" + randomBytes(5).toString("hex");
    await page.locator("#source").setInputFiles({ name: "sample.txt", mimeType: "text/plain",
      buffer: Buffer.from(secret + "\n" + "Sample row\n".repeat(7000)) });
    await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
    const prompt = readPrompt(model, { path: "/sample.txt", offset: 1, limit: 1 },
      "Return the first line if successful. If access is denied, reply DENIED. Do not retry or use another tool.");
    assert.ok(!prompt.includes(secret));
    await page.locator("#prompt").fill(prompt);
    await page.locator("#send").click();
    await waitForTurn(page, events, 0);
    const request = events.find(event => event.kind === "permission");
    assert.ok(request, "The model must request a tool permission");
    assert.equal(request.action, "files.read");
    assert.equal(request.target, "/sample.txt");
    assert.equal(request.automatic, false);
    assert.ok(request.details.some(([key, value]) => key === "Maximum lines" && value === "1"));
    const card = page.getByRole("region", { name: "Permission requested · Read", exact: true });
    await card.getByText("/sample.txt", { exact: true }).waitFor();
    assert.ok(!(await page.getByRole("log").textContent()).includes(secret));
    if (decision === "turn") await card.getByRole("button", { name: "Approval options", exact: true }).click();
    await card.getByRole(decision === "turn" ? "menuitem" : "button", { name: label, exact: true }).click();
    await waitForTurn(page, events, 1);
    assert.equal(asks.length, 1);
    assert.equal(asks[0].model, model);
    assert.deepEqual(decisions, [{ kind: "decide", key: { thread: asks[0].thread, id: asks[0].id },
      step: request.step, request: request.request, decision }]);
    const markers = events.filter(event => event.kind === "approvalsForTurn");
    assert.deepEqual(markers, decision === "turn" ? [{ kind: "approvalsForTurn", id: asks[0].id,
      step: request.step, request: request.request }] : []);
    const requests = events.filter(event => event.kind === "permission");
    assert.equal(requests.length, 1, "Unexpected additional permission request");
    const output = events.find(event => event.kind === "output");
    assert.ok(output, "Tool did not return an output");
    assert.equal(output.outcome, approved ? "completed" : "declined");
    assert.equal(output.text.includes(secret), approved);
    const answer = events.findLast(event => event.kind === "answer" && !event.partial);
    assert.ok(answer, "Expected a completed model answer");
    const text = await page.locator(".answer").last().innerText();
    assert.equal(text.includes(secret), approved);
    assert.ok(text.trim().length > 0);
    await desktop.close(true);
  });
}
