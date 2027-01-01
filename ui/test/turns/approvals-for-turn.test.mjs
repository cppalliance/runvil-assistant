import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 60000 };
const choice = page => page.getByRole("menuitem", { name: "Allow remaining approvals for this turn", exact: true });
const active = page => page.getByText("Approvals allowed for this turn.", { exact: true });
const unknown = page => page.getByText("Connection lost. Reconnect to confirm this turn’s approval scope.", { exact: true });
const online = page => page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
const permission = (events, thread) => events.findLast(value => value.kind === "turn"
  && value.key.thread === thread && value.event.kind === "permission")?.event;

async function ask(page, fixture, prompt, ...commands) {
  await chooseModel(page);
  fixture.requestCommands(...commands);
  await page.locator("#prompt").fill(prompt);
  await page.locator("#send").click();
  await page.getByRole("button", { name: "Approval options", exact: true }).click();
  await choice(page).waitFor();
}

test("turn scope isolates two waiting chats, confirms after reconnect, ends on Stop and stays historical after restart", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], events = [], reconnect = Promise.withResolvers();
  let loseMarker = false, holdReconnect = false;
  t.after(() => reconnect.resolve());
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(async frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (holdReconnect && command.recover?.length) await reconnect.promise;
      server.send(frame);
    });
    server.onMessage(async frame => {
      const event = JSON.parse(frame); events.push(event);
      if (loseMarker && event.kind === "turn" && event.event.kind === "approvalsForTurn") {
        loseMarker = false; holdReconnect = true;
        await Promise.all([client.close(), server.close()]);
      } else client.send(frame);
    });
  });
  await page.reload(); await online(page);
  await ask(page, fixture, "Scope A", { path: "/first.txt" }, { path: "/second.txt" });
  const a = commands.findLast(command => command.kind === "ask");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await ask(page, fixture, "Scope B", { path: "/other.txt" });
  const b = commands.findLast(command => command.kind === "ask");
  await page.locator("nav .chat").filter({ hasText: "Scope A" }).click();
  await page.getByRole("button", { name: "Approval options", exact: true }).click();
  const card = page.getByRole("region", { name: "Permission requested · Read", exact: true });
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    await page.waitForFunction(() => {
      const menu = document.querySelector(".approval-options:popover-open");
      if (!menu) return false;
      const bounds = menu.getBoundingClientRect();
      return bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
    });
    t.diagnostic(JSON.stringify(await page.locator(".approval-options:popover-open").evaluate(node => {
      const { left, top, right, bottom, width } = node.getBoundingClientRect();
      return { viewport: [innerWidth, innerHeight], menu: { left, top, right, bottom, width } };
    })));
    const help = await choice(page).getAttribute("aria-describedby");
    assert.ok(help);
    await card.locator(`[id="${help}"]`).waitFor();
    assert.match(await card.locator(`[id="${help}"]`).textContent(), /^Allow remaining approvals for this turn covers this request/);
    assert.equal(await card.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    assert.equal(await choice(page).evaluate(node => node.classList.contains("allow")), false);
    assert.equal(await card.getByRole("button", { name: "Allow once", exact: true }).evaluate(node => node.classList.contains("allow")), true);
    await card.evaluate(node => node.scrollIntoView({ block: "start" }));
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `turn-approval-${width}.png`), scale: "css" });
  }
  loseMarker = true;
  await choice(page).click();
  await unknown(page).waitFor();
  assert.equal(await active(page).count(), 0);
  assert.equal(commands.filter(command => command.kind === "decide").length, 1);
  assert.deepEqual(commands.find(command => command.kind === "decide"), {
    kind: "decide", key: { thread: a.thread, id: a.id }, step: 1, request: 1, decision: "turn",
  });
  reconnect.resolve();
  await active(page).waitFor();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await page.getByText("Ends when this turn finishes or stops.", { exact: true }).waitFor();
  assert.equal(commands.filter(command => command.kind === "decide").length, 1);
  assert.ok(events.some(value => value.kind === "resumed" && value.key.thread === a.thread && value.resume?.approvalsForTurn));
  assert.equal(permission(events, a.thread).automatic, true, "A's second tool uses only its own turn scope");
  assert.equal(permission(events, b.thread).automatic, false);
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("nav .chat").filter({ hasText: "Scope B" }).click();
  await page.getByRole("button", { name: "Approval options", exact: true }).click();
  await choice(page).waitFor();
  assert.equal(await active(page).count(), 0);
  await page.locator("nav .chat").filter({ hasText: "Scope A" }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await active(page).count(), 0);
  assert.equal(await page.getByText("Remaining approvals were allowed for this turn.", { exact: true }).count(), 1);
  await page.locator("nav .chat").filter({ hasText: "Scope B" }).click();
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" B done");
  await page.locator(".answer-actions").last().waitFor();
  await desktop.close(true);

  const restarted = await launch(), next = restarted.page;
  await next.locator("nav .chat").filter({ hasText: "Scope A" }).click();
  assert.equal(await active(next).count(), 0);
  assert.equal(await next.getByText("Remaining approvals were allowed for this turn.", { exact: true }).count(), 1);
  await ask(next, fixture, "Next A turn", { path: "/new.txt" });
  await choice(next).waitFor();
  await next.getByRole("menu", { name: "Approval options", exact: true }).press("Escape");
  await next.getByRole("button", { name: "Stop", exact: true }).click();
  await next.getByText("Stopped", { exact: true }).last().waitFor();
  await restarted.close(true);
});

test("lost unaccepted turn decision reoffers the exact review without automatic resend", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const decisions = [], resumes = [], reconnect = Promise.withResolvers();
  let drop = true, waiting = false;
  t.after(() => reconnect.resolve());
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(async frame => {
      const command = JSON.parse(frame);
      if (waiting && command.recover?.length) await reconnect.promise;
      if (command.kind === "decide") {
        decisions.push(command);
        if (drop) { drop = false; waiting = true; await Promise.all([client.close(), server.close()]); return; }
      }
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "resumed") resumes.push(event);
      client.send(frame);
    });
  });
  await page.reload(); await online(page);
  await ask(page, fixture, "Explicit retry", { path: "/retry.txt" });
  await choice(page).click();
  await unknown(page).waitFor();
  reconnect.resolve();
  await page.getByRole("button", { name: "Approval options", exact: true }).click();
  await choice(page).waitFor();
  assert.equal(resumes.at(-1).resume.approvalsForTurn, false);
  assert.deepEqual(resumes.at(-1).resume.approval, { step: 1, request: 1 });
  assert.equal(decisions.length, 1);
  assert.equal(await active(page).count(), 0);
  await page.getByRole("button", { name: "Allow once", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(decisions.length, 2);
  assert.deepEqual({ ...decisions[1], decision: "turn" }, decisions[0]);
  assert.equal(await active(page).count(), 0);
  fixture.finish(" once");
  await page.locator(".answer-actions").last().waitFor();
  await desktop.close(true);
});
