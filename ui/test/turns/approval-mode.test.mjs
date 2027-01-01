import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 60000 };
const refusal = "Finish or stop all running chats before enabling approvals.";
const online = page => page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
const enable = page => page.getByRole("button", { name: "Enable approvals", exact: true });

async function disable(page, fixture) {
  await chooseModel(page);
  fixture.requestCommands({ target_directory: "/" });
  await page.locator("#prompt").fill("List before enabling review again");
  await page.locator("#send").click();
  await page.locator(".approval").getByRole("button", { name: "Approval options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Disable approvals until restart", exact: true }).click();
  await page.locator("#approval-mode").getByText("Approvals disabled", { exact: true }).waitFor();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
}

test("enable preserves a rich draft and paused queue, then the next tool waits for Deny", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], events = [];
  const confirmations = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      events.push(event);
      if (event.kind === "approvalMode" && !event.disabled) {
        confirmations.push(() => client.send(frame));
        return;
      }
      if (event.kind === "enableApprovalsResult") {
        confirmations.push(() => client.send(frame));
        return;
      }
      client.send(frame);
    });
  });
  await page.reload(); await disable(page, fixture);
  const prompt = page.locator("#prompt"), queue = page.locator("#follow-ups");
  assert.ok(await enable(page).isDisabled());
  await page.locator("#approval-mode-reason").getByText(refusal, { exact: true }).waitFor();
  await prompt.fill("Queued request waits"); await prompt.press("Control+Enter");
  await queue.getByRole("button", { name: "Pause queue", exact: true }).click();
  await prompt.fill("Keep this rich draft");
  await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("RICH-DRAFT-CONTENT") });
  await page.locator("#selected").getByRole("button", { name: "Open file draft.txt", exact: true }).waitFor();
  await prompt.evaluate(node => node.setSelectionRange(2, 9, "backward"));
  fixture.finish(" complete");
  await page.locator(".answer-actions").last().waitFor();
  await page.setViewportSize({ width: 620, height: 760 });
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "approval-mode-idle.png"), scale: "css" });
  await enable(page).click();
  await page.getByRole("button", { name: "Enabling approvals…", exact: true }).waitFor();
  assert.ok(await page.getByRole("button", { name: "Enabling approvals…", exact: true }).isDisabled());
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "approval-mode-pending.png"), scale: "css" });
  await eventually(() => events.some(event => event.kind === "enableApprovalsResult"));
  assert.equal(events.find(event => event.kind === "enableApprovalsResult").error, null);
  for (const confirm of confirmations) confirm();
  await page.locator("#approval-mode").waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    ["Keep this rich draft", 2, 9, "backward"]);
  assert.equal(await queue.getByRole("listitem").count(), 1);
  await queue.getByText("Queue paused", { exact: true }).waitFor();
  assert.equal(commands.filter(command => command.kind === "enableApprovals").length, 1);
  assert.equal(commands.filter(command => command.kind === "ask" || command.kind === "askQueued").length, 1);
  await page.locator("#selected").getByRole("button", { name: "Open file draft.txt", exact: true }).click();
  assert.equal(await page.locator("#file-source").textContent(), "RICH-DRAFT-CONTENT");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "private.txt", mimeType: "text/plain",
    buffer: Buffer.from("SECRET-AFTER-ENABLE\n" + "private filler\n".repeat(6000)) });
  fixture.requestCommands({ path: "/private.txt", offset: 1, limit: 1 });
  await prompt.fill("Review this read"); await page.locator("#send").click();
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const permission = events.findLast(event => event.kind === "turn" && event.event.kind === "permission").event;
  assert.equal(permission.automatic, false);
  const output = events.findLast(event => event.kind === "turn" && event.event.kind === "output").event;
  assert.equal(output.outcome, "declined");
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /SECRET-AFTER-ENABLE/);
  fixture.finish(" denied");
  await page.locator(".answer").last().getByText("Hello denied", { exact: true }).waitFor();
  await desktop.close(true);
});

test("a stale idle window receives real busy refusal; a lost enable reply reconciles without replay", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], events = [];
  const hidden = { thread: crypto.randomUUID(), id: crypto.randomUUID() };
  let remote, loseReply = false;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer(); remote = server;
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame); events.push(event);
      // Model another window's work before this window has learned of it.
      if (event.kind === "turn" && event.key.thread === hidden.thread) return;
      if (loseReply && event.kind === "approvalMode" && !event.disabled) return;
      if (loseReply && event.kind === "enableApprovalsResult") {
        loseReply = false;
        return Promise.all([client.close(), server.close()]);
      }
      client.send(frame);
    });
  });
  await page.reload(); await disable(page, fixture);
  fixture.finish(" first"); await page.locator(".answer-actions").last().waitFor();
  await page.locator("#prompt").fill("Independent draft");
  remote.send(JSON.stringify({ kind: "ask", ...hidden, prompt: "Other window is working", model: "openrouter/vendor/fixture" }));
  await eventually(() => fixture.exchanges.length === 3);
  assert.ok(await enable(page).isEnabled());
  await enable(page).click();
  await page.locator("#approval-mode-reason").getByText(refusal, { exact: true }).waitFor();
  assert.equal(events.findLast(event => event.kind === "enableApprovalsResult").error, refusal);
  assert.ok(await page.locator("#approval-mode").isVisible());
  assert.equal(await page.locator("#prompt").inputValue(), "Independent draft");
  remote.send(JSON.stringify({ kind: "stop", key: hidden }));
  await eventually(() => events.some(event => event.kind === "turn" && event.key.thread === hidden.thread && event.event.kind === "stopped"));
  loseReply = true;
  await enable(page).click();
  await page.locator("#approval-mode").waitFor({ state: "hidden" }); await online(page);
  assert.equal(events.findLast(event => event.kind === "ready").approvalsDisabled, false);
  assert.equal(commands.filter(command => command.kind === "enableApprovals").length, 2);
  assert.equal(await page.locator("#prompt").inputValue(), "Independent draft");
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});

test("another connected client enables review and the existing window follows authoritative mode", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await disable(page, fixture);
  fixture.finish(" complete"); await page.locator(".answer-actions").last().waitFor();
  await page.locator("#prompt").fill("Draft in this window");
  await page.evaluate(() => new Promise((resolve, reject) => {
    const socket = new WebSocket(new URL("/socket", location.href));
    const timer = setTimeout(() => { socket.close(); reject(new Error("Mode result did not arrive")); }, 5000);
    socket.onopen = () => socket.send(JSON.stringify({ token: window.assistantToken }));
    socket.onmessage = ({ data }) => {
      const event = JSON.parse(data);
      if (event.kind === "ready") socket.send(JSON.stringify({ kind: "enableApprovals" }));
      if (event.kind === "enableApprovalsResult") {
        clearTimeout(timer); socket.close();
        if (event.error) reject(new Error(event.error)); else resolve();
      }
    };
  }));
  await page.locator("#approval-mode").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#prompt").inputValue(), "Draft in this window");
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});

async function eventually(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.ok(check(), "Expected an approval-mode wire event");
}
