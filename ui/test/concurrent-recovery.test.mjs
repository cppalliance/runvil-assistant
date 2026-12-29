import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "./desktop.mjs";

for (const choice of ["type", "new chat", "project"]) test("selection and input survive delayed recovery: " + choice, {
  skip: process.platform !== "win32", timeout: 40000,
}, async t => {
  const { fixture, profile, launch } = await session(t);
  const draft = { id: crypto.randomUUID(), text: "Original request", model: "openrouter/vendor/fixture" };
  const project = { id: "demo", name: "Example", path: toNamespacedPath(join(profile, "Example")) };
  await mkdir(project.path);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ items: [draft], selected: 0, projects: [project] })));
  const desktop = await launch();
  const { page } = desktop;
  const commands = [];
  const held = Promise.withResolvers();
  let submitted = false, restoring = false, holding = true;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    const frames = [];
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (command.kind === "ask") submitted = true;
      if (command.kind === "remember" && submitted && !restoring) return;
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (frames.length || (holding && event.kind === "resumed" && event.restore)) {
        frames.push(frame);
        held.resolve(() => { restoring = true; holding = false; for (const held of frames.splice(0)) client.send(held); });
      } else client.send(frame);
    });
  });
  await page.reload();
  const prompt = page.locator("#prompt");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await page.reload();
  const release = await held.promise;
  assert.equal(await prompt.inputValue(), draft.text);
  assert.ok(await page.locator("#send").isDisabled());
  if (choice === "type") await prompt.fill("Typed while the other chat is recovering");
  else if (choice === "new chat") await page.locator("#create").click();
  else await page.getByRole("button", { name: "Start new chat in Example", exact: true }).click();
  release();
  await page.waitForFunction(() => document.querySelectorAll("nav .chat.running").length === 1);
  if (choice === "type") {
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    assert.equal(await prompt.inputValue(), "Typed while the other chat is recovering");
  } else {
    assert.equal(await prompt.inputValue(), "");
    assert.ok(await page.locator("#transcript").isHidden());
    assert.equal(await page.locator("nav .chat[aria-current]").count(), 0);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("nav .chat.running").length === 1);
    assert.equal(await prompt.inputValue(), "");
    assert.ok(await page.locator("#transcript").isHidden());
    if (choice === "project") await page.locator("#project-name").getByText("Example", { exact: true }).waitFor();
  }
  assert.equal(await page.locator("nav .chat").count(), 1);
  assert.equal(commands.filter(c => c.kind === "ask").length, 1);
  assert.equal(fixture.exchanges.length, 1);
  fixture.finish(" restored");
  if (choice !== "type") await page.locator("nav .chat").click();
  await page.locator(".answer").getByText("Hello restored", { exact: true }).waitFor();
  if (choice === "type") assert.equal(await prompt.inputValue(), "Typed while the other chat is recovering");
  await desktop.close(true);
});
