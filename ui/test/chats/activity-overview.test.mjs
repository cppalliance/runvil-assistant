import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("Activity preserves reviews, unread cutoffs, drafts and Files across reconnect", {
  skip: process.platform !== "win32", timeout: 70000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], events = [];
  let drop;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    drop = () => Promise.all([client.close(), server.close()]);
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => { events.push(JSON.parse(frame)); client.send(frame); });
  });
  await page.reload();
  await chooseModel(page);
  const prompt = page.locator("#prompt"), panel = page.locator("#activity-overview");
  const row = name => panel.locator("li button").filter({ hasText: name });
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Original attachment") });
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  await prompt.fill("A needs review");
  await page.locator("#send").click();
  await page.locator(".approval").getByText("/review.txt", { exact: true }).waitFor();
  const permission = events.find(event => event.kind === "turn" && event.event.kind === "permission");
  for (const name of ["B running", "C failure"]) {
    await page.locator("#create").click(); await chooseModel(page);
    await prompt.fill(name); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  }
  const running = fixture.exchanges[1];
  await page.locator("#create").click(); await prompt.fill("Keep this draft");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  fixture.exchanges[2].res.destroy();
  await page.waitForFunction(() => document.querySelectorAll("nav .chat.unread").length === 1);
  await prompt.focus(); await page.keyboard.press("Control+Alt+u");
  await row("A needs review").getByText("Needs approval", { exact: true }).waitFor();
  await row("C failure").getByText("Failed · Unread", { exact: true }).waitFor();
  await page.keyboard.press("Control+,");
  assert.equal(await page.locator("dialog[open]").count(), 1);
  await page.locator("#activity-read").click();
  await row("C failure").waitFor({ state: "detached" });
  fixture.finish(" later", undefined, "stop", running);
  await row("B running").getByText("Completed · Unread", { exact: true }).waitFor();
  for (const name of ["A needs review", "B running"]) {
    const indicators = await row(name).evaluate(button => ["::before", "::after"].map(pseudo => getComputedStyle(button, pseudo).content));
    assert.ok(indicators.every(content => content === "none" || content === "normal"));
  }
  assert.equal(await row("B running").locator("strong").evaluate(title => getComputedStyle(title, "::after").content), '""');
  await drop(); await page.waitForFunction(() => !document.querySelector("#send").disabled);
  await row("A needs review").getByText("Needs approval", { exact: true }).waitFor();
  assert.equal(await panel.locator("li").count(), 2);
  assert.equal(commands.filter(c => c.kind === "ask").length, 3);
  assert.equal(commands.filter(c => c.kind === "decide").length, 0);
  await page.keyboard.press("Control+Alt+u"); await panel.waitFor({ state: "hidden" });
  assert.equal(await prompt.evaluate(node => document.activeElement === node), true);
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.equal(await page.locator("#file-viewer").isVisible(), true);
  await page.locator("#activity-toggle").click(); await row("B running").click();
  await page.locator(".answer").last().getByText("Hello later", { exact: true }).waitFor();
  await page.locator("#activity-toggle").click(); await row("A needs review").click();
  await page.locator(".approval").getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const decisions = commands.filter(c => c.kind === "decide");
  assert.equal(decisions.length, 1); assert.deepEqual(decisions[0].key, permission.key);
  assert.equal(decisions[0].request, permission.event.request);
  fixture.finish(" denied");
  await page.locator(".answer").last().getByText("Hello denied", { exact: true }).waitFor();
  await page.locator("#activity-toggle").click(); await page.locator("#activity-empty").waitFor();
  await page.keyboard.press("Escape"); await desktop.close(true);
});
