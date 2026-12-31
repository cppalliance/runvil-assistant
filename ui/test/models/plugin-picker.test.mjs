import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session, savedState } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };

test("queued plugin choices survive reload and keep the original approval", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], permissions = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "turn" && event.event.kind === "permission") permissions.push(event);
      client.send(frame);
    });
  });
  await page.reload();
  await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Private until approved") });
  fixture.requestCommands({ path: "/note.txt" });
  const prompt = page.locator("#prompt");
  await prompt.fill("Read the note");
  await page.locator("#send").click();
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  const original = permissions[0];
  const picker = page.getByRole("dialog", { name: "Plugins for this chat" });
  const choose = async label => {
    await page.getByRole("button", { name: "Plugins", exact: true }).click();
    await picker.getByRole("button", { name: label, exact: true }).click();
    await page.keyboard.press("Escape");
  };
  await choose("None");
  await prompt.fill("Continue without tools");
  await page.locator("#queue").click();
  const queued = page.getByRole("region", { name: "Queued messages" });
  const reason = "Next turn only: this message uses different plugins.";
  await queued.getByText(reason, { exact: true }).waitFor();
  assert.equal(await queued.getByRole("button", { name: "Steer", exact: true }).isDisabled(), true);
  await choose("All installed");
  await page.reload();
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  await queued.getByText(reason, { exact: true }).waitFor();
  assert.equal(commands.filter(command => ["decide", "steer", "stop"].includes(command.kind)).length, 0);
  assert.deepEqual(permissions.at(-1).key, original.key);
  assert.equal(permissions.at(-1).event.request, original.event.request);
  await approval.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator("article").first().locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" denied");
  await page.locator("article").first().locator(".answer-actions").waitFor();
  await queued.getByRole("button", { name: "Resume", exact: true }).click();
  await page.locator("article").nth(1).locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const next = commands.find(command => command.kind === "askQueued" && command.input.prompt === "Continue without tools");
  assert.deepEqual(next.input.plugins, []);
  assert.equal(fixture.exchanges.at(-1).tools?.length ?? 0, 0);
  const decisions = commands.filter(command => command.kind === "decide");
  assert.equal(decisions.length, 1);
  assert.deepEqual(decisions[0].key, original.key);
  assert.equal(decisions[0].request, original.event.request);
  fixture.finish(" without tools");
  await page.locator("article").nth(1).locator(".answer-actions").waitFor();
  await choose("All installed");
  await prompt.fill("Continue with default plugins");
  await prompt.press("Enter");
  await page.locator("article").nth(2).locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.ok(fixture.exchanges.at(-1).tools.some(tool => tool.function.name === "Read"));
  fixture.finish(" restored");
  await page.locator("article").nth(2).locator(".answer-actions").waitFor();
  await desktop.close(true);
});

test("plugin choices preserve all, none and unavailable names across restart", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const state = join(profile, "state"), path = join(state, "drafts.json");
  await mkdir(state);
  await writeFile(path, JSON.stringify(savedState({ selected: 0, items: [
    { id: crypto.randomUUID(), text: "All plugins draft", model: "openrouter/vendor/fixture", plugins: null },
    { text: "Unavailable choice", model: "openrouter/vendor/fixture", plugins: ["missing-installed-plugin"] },
  ] })));
  const desktop = await launch(), { page } = desktop;
  const picker = page.getByRole("dialog", { name: "Plugins for this chat" });
  const trigger = page.getByRole("button", { name: "Plugins", exact: true });
  await trigger.click();
  const installed = await picker.getByRole("checkbox").count();
  assert.ok(installed >= 2);
  assert.equal(await picker.getByRole("checkbox", { checked: true }).count(), installed);
  await picker.getByRole("button", { name: "None", exact: true }).click();
  assert.equal(await picker.getByRole("checkbox", { checked: true }).count(), 0);
  await page.keyboard.press("Escape");
  await page.reload();
  await trigger.click();
  assert.equal(await picker.getByRole("checkbox", { checked: true }).count(), 0);
  await page.keyboard.press("Escape");
  await page.locator("nav .chat").filter({ hasText: "Unavailable choice" }).click();
  await trigger.click();
  const missing = picker.getByRole("checkbox", { name: /missing-installed-plugin/ });
  assert.equal(await missing.isChecked(), true);
  await picker.getByText("Not installed", { exact: true }).waitFor();
  // Removing an unavailable name removes its entire checkbox row.
  await missing.click();
  assert.equal(await missing.count(), 0);
  assert.equal(await picker.getByRole("checkbox", { checked: true }).count(), 0);
  await picker.getByRole("button", { name: "All installed", exact: true }).click();
  assert.equal(await picker.getByRole("checkbox", { checked: true }).count(), installed);
  await page.keyboard.press("Escape");
  await page.locator("nav .chat").filter({ hasText: "All plugins draft" }).click();
  await page.setViewportSize({ width: 390, height: 760 });
  await trigger.click();
  assert.ok(await picker.evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; }));
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#send").evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; }));
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
  const saved = JSON.parse(await readFile(path, "utf8"));
  assert.deepEqual(saved.items.find(item => item.text === "All plugins draft").plugins, []);
  assert.equal(saved.items.find(item => item.text === "Unavailable choice").plugins, null);
  const reopened = await launch();
  await reopened.page.getByRole("button", { name: "Plugins", exact: true }).click();
  assert.equal(await reopened.page.getByRole("dialog", { name: "Plugins for this chat" }).getByRole("checkbox", { checked: true }).count(), 0);
  await reopened.page.keyboard.press("Escape");
  await reopened.close(true);
});
