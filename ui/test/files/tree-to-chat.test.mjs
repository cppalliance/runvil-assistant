import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("add a project file reference to the draft without reading or sending it", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Runvil");
  const name = "Guide [A] (v2).txt";
  const path = "/project/docs/" + name;
  const link = "[Guide \\[A\\] (v2).txt](/project/docs/Guide [A] (v2\\).txt)";
  const draft = "Review this please";
  const text = "Private project notes";
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "docs", name), text);
  await mkdir(join(profile, "state"));
  const items = [draft, "Other draft"].map(text => ({
    text, project: "demo", model: "openrouter/vendor/fixture",
  }));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items, selected: 0, projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }],
  })));

  const desktop = await launch();
  const { page } = desktop;
  const requests = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (["ask", "previewFile", "findFiles"].includes(command.kind)) requests.push(command);
      server.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#project-name").getByText("Runvil").waitFor();
  const prompt = page.locator("#prompt");
  const panel = page.locator("#file-viewer");
  const docs = panel.getByRole("treeitem", { name: "docs", exact: true });
  const file = panel.getByRole("treeitem", { name, exact: true });
  const add = page.getByRole("menuitem", { name: "Add to chat", exact: true });
  const focused = control => control.evaluate(node => document.activeElement === node);
  const browse = async () => {
    await page.locator("#toggle-panel").click();
    await docs.click();
    await file.waitFor();
  };
  const checkDraft = async expected => {
    assert.ok(await focused(prompt));
    assert.equal(await prompt.inputValue(), expected);
    assert.equal(await page.locator("article").count(), 0);
    assert.deepEqual(requests, []);
    assert.equal(fixture.exchanges.length, 0);
  };

  await prompt.evaluate(node => node.setSelectionRange(7, 11));
  await browse();
  await file.click({ button: "right" });
  await add.waitFor();
  assert.ok(await focused(add));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../tree-to-chat.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  await add.waitFor({ state: "hidden" });
  assert.ok(await focused(file));
  assert.equal(await prompt.inputValue(), draft);

  // A temporarily read-only composer refuses the single-reference route too.
  await prompt.evaluate(node => { node.readOnly = true; });
  const before = await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  await page.keyboard.press("Shift+F10"); await add.waitFor(); await page.keyboard.press("Enter");
  await panel.locator(".tree-selection").getByRole("alert").waitFor();
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), before);
  assert.deepEqual(requests, []); assert.equal(fixture.exchanges.length, 0);
  await prompt.evaluate(node => { node.readOnly = false; }); await file.focus();
  await page.keyboard.press("Shift+F10");
  await add.waitFor();
  assert.ok(await focused(add));
  await page.keyboard.press("Enter");
  await checkDraft("Review " + link + " please");
  assert.ok(await file.isVisible());
  assert.equal(await docs.getAttribute("aria-expanded"), "true");
  await prompt.press("Control+z");
  await checkDraft(draft);

  // An open file action cannot follow the user into a different chat.
  await file.click({ button: "right" });
  await add.waitFor();
  const chat = title => page.locator("nav .chat").filter({ hasText: title });
  await chat("Other draft").click();
  assert.ok(await add.isHidden());
  assert.ok(await panel.isHidden());
  assert.equal(await prompt.inputValue(), "Other draft");
  await chat(draft).click();
  await prompt.evaluate(node => node.setSelectionRange(7, 7));
  await browse();
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  await file.click({ button: "right" });
  await add.click();
  await panel.waitFor({ state: "hidden" });
  const message = "Review " + link + " this please";
  await checkDraft(message);

  await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(requests.map(r => r.kind), ["ask"]);
  assert.equal(requests[0].prompt, message);
  assert.deepEqual(requests[0].files, []);
  assert.equal(fixture.exchanges.length, 1);
  const sent = fixture.exchanges[0].messages;
  assert.ok(sent.at(-1).content.endsWith(message));
  assert.ok(!JSON.stringify(sent).includes(text));
  fixture.finish(" done");
  await page.getByText("Hello done").waitFor();

  const reference = page.locator(".user-message").getByRole("button", { name, exact: true });
  await reference.click();
  const source = panel.locator("#file-source");
  await source.waitFor();
  assert.equal(await source.textContent(), text);
  assert.deepEqual(requests.map(r => r.kind), ["ask", "previewFile"]);
  assert.equal(requests[1].path, path);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
