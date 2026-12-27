// Run directly with an explicit selector. Never part of the fixture suites.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { liveSession } from "./desktop.mjs";
import { waitForTurn } from "./live-progress.mjs";
import { projectCheck } from "./live-project.mjs";
import { shellCheck } from "./live-shell.mjs";
import { denialCheck } from "./live-denial.mjs";
import { grepCheck } from "./live-grep.mjs";
import { discoveryCheck } from "./live-discovery.mjs";

const [model, ...extra] = process.argv.slice(2);
const select = extra.length === 1 && extra[0] === "--select";
if (!model?.includes("/") || (extra.length && !select) || process.env.CI) {
  throw Error("Run locally with npm run test:live --prefix ui -- <exact-model> [--select]");
}

async function project(profile, name, secret) {
  const folder = { id: "demo", name: "Runvil", path: toNamespacedPath(join(profile, "Runvil")) };
  const state = join(profile, "state");
  await mkdir(folder.path);
  await writeFile(join(folder.path, name), secret + "\n");
  await mkdir(state);
  await writeFile(join(state, "drafts.json"), JSON.stringify({
    projects: [folder], items: [], selected: null,
  }));
}

const read = (path, project) => ({ kind: "read", automatic: false, project, path, offset: 1, limit: 1 });
const hidden = randomBytes(5).toString("hex") + ".txt";
async function recoverRead({ page, send, approve, next, answer, secret }) {
  await send("Use Read with offset 1 and limit 1 for /project/missing.txt. Wait for its result. "
    + "Only if that fails, use Read with offset 1 and limit 1 for /project/note.txt. "
    + "Use no other tools. Report the line you retrieved.");
  await page.locator(".approval").getByText("/project/missing.txt", { exact: true }).waitFor();
  await approve();
  await next();
  await page.getByText("Read failed · /project/missing.txt", { exact: true }).waitFor();
  await page.locator(".approval").getByText("/project/note.txt", { exact: true }).waitFor();
  await approve();
  assert.ok((await answer()).includes(secret), "Recovery did not deliver the approved line");
}

async function recoverShell({ page, secret, send, approve, next, answer }) {
  await page.locator("#source").setInputFiles({
    name: "sample.txt", mimeType: "text/plain",
    buffer: Buffer.from(secret + "\n" + "filler\n".repeat(10000)),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  await send('Exercise the shell error path. Call Shell with {"command":"if true; then"} exactly as written. '
    + 'That syntax error is intentional. Wait for it. Then call Shell with {"command":"head -n 1 /sample.txt"}. '
    + "Do not run other tools. Return the first line.");
  await approve();
  await next();
  await page.getByText("Command failed (if true; then)", { exact: true }).click();
  await page.getByText(/Shell could not finish this command.*syntax/).waitFor();
  await approve();
  assert.ok((await answer()).includes(secret), "No result after the command failure");
}

const shell = command => ({ kind: "review", automatic: false, command, directory: "/", timeoutMs: 30000 });
const scenarios = [
  [projectCheck, "note.txt", [read("/project/note.txt", "Runvil")]],
  [shellCheck, null, [shell("head -n 1 /sample.txt")]],
  [recoverShell, null, [shell("if true; then"), shell("head -n 1 /sample.txt")], ["failed", "completed"]],
  [denialCheck, null, [read("/sample.txt", null)], ["declined"]],
  [recoverRead, "note.txt", [
    read("/project/missing.txt", "Runvil"), read("/project/note.txt", "Runvil"),
  ], ["failed", "completed"]],
  [grepCheck, null, [{ kind: "grep", project: null, path: "/sample.txt", pattern: "orchard", options: ['output_mode="content"'] }]],
  [discoveryCheck, hidden, [
    { kind: "listDir", project: "Runvil", path: "/project", ignore: [] },
    read("/project/" + hidden, "Runvil"),
  ]],
];

for (const [check, filename, calls, outcomes = calls.map(() => "completed")] of scenarios) {
  test(check.name + " with " + model, async t => {
    const { profile, launch } = await liveSession(t);
    const secret = "RIVER-" + randomBytes(5).toString("hex");
    if (filename) await project(profile, filename, secret);
    const desktop = await launch();
    const { page } = desktop;
    const asks = [], decisions = [], events = [];
    page.on("websocket", socket => {
      socket.on("framesent", ({ payload }) => {
        const message = JSON.parse(String(payload));
        if (message.kind === "ask") asks.push({ thread: message.thread, id: message.id, model: message.model });
        if (message.kind === "decide") decisions.push(message);
      });
      socket.on("framereceived", ({ payload }) => {
        const event = JSON.parse(String(payload));
        if (event.step || ["answer", "stopped", "failed"].includes(event.kind)) events.push(event);
      });
    });
    if (filename) {
      await page.getByRole("button", { name: "Start new chat in Runvil" }).click();
      assert.equal(await page.locator("#project-name").innerText(), "Runvil");
    }
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#model-name")?.textContent
      && document.querySelector("#connection")?.textContent === "", undefined, { polling: 100 });
    if (select && await page.locator("#model-name").textContent() !== model) {
      await page.getByTitle("Select model").click();
      await page.getByRole("textbox", { name: "Runvil model" }).fill(model);
      await page.getByRole("button", { name: "Use model" }).click();
      await page.waitForFunction(expected => document.querySelector("#model-name")?.textContent === expected, model);
    }
    const selected = async () => assert.equal(await page.locator("#model-name").textContent(), model,
      "Expected a matching model in the desktop. Use --select to choose it in this test window.");
    await selected();
    if (filename) assert.equal(await page.locator("#project-name").innerText(), "Runvil");

    let step = 0;
    async function next() {
      await waitForTurn(page, events, step);
      const event = events.at(-1);
      assert.equal(asks.length, 1);
      assert.equal(asks[0].model, model);
      assert.equal(event?.kind, calls[step].kind, "Unexpected step " + (step + 1) + ": " + event?.kind);
      assert.ok(isDeepStrictEqual(event, { ...calls[step], id: asks[0].id, step: step + 1 }),
        "Unexpected " + event.kind + " arguments at step " + (step + 1) + ". No approval sent.");
      assert.ok(await page.locator(".approval .allow:enabled").isVisible());
    }
    async function send(prompt) {
      assert.ok(!prompt.includes(secret));
      await selected();
      const editor = page.locator("#prompt");
      await editor.click();
      await editor.fill(prompt);
      await page.locator("#send").click();
      await page.locator("article").waitFor();
      await next();
    }
    async function decide(allow) {
      await selected();
      await next();
      assert.equal(allow, outcomes[step] !== "declined");
      await page.locator(".approval").getByRole("button", { name: allow ? "Allow once" : "Deny" }).click();
      step++;
    }
    async function answer() {
      await waitForTurn(page, events, step);
      assert.equal(step, calls.length);
      const final = events.at(-1);
      assert.equal(final?.kind, "answer", "Expected a final answer, got " + final?.kind);
      assert.equal(final.partial, false);
      const id = asks[0].id;
      assert.equal(final.id, id);
      assert.deepEqual(decisions, outcomes.map((outcome, i) => ({
        kind: "decide", key: { thread: asks[0].thread, id }, step: i + 1, decision: outcome === "declined" ? "deny" : "once",
      })));
      assert.deepEqual(events.slice(0, -1).map(e => [e.id, e.step, e.kind, e.outcome]),
        calls.flatMap((call, i) => [
          [id, i + 1, call.kind, undefined],
          ...(outcomes[i] === "declined" ? [] : [[id, i + 1, "toolStarted", undefined]]),
          [id, i + 1, "output", outcomes[i]],
        ]));
      assert.equal(events.at(-2).text.includes(secret), outcomes.at(-1) === "completed");
      return (await page.locator(".answer").last().innerText()).trim();
    }
    await check({ page, secret, send, next, approve: () => decide(true), deny: () => decide(false), answer });
    await desktop.close(true);
    assert.equal(asks.length, 1, "An extra prompt was sent");
    assert.equal(asks[0].model, model);
  });
}
