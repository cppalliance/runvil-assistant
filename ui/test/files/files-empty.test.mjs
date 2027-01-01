import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("Files opens without a project and the picker preserves drafts through cancel, failure and selection", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { id: "demo", name: "Example", path: toNamespacedPath(join(profile, "Example")) };
  await mkdir(project.path);
  await writeFile(join(project.path, "note.txt"), "Local preview contents");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ projects: [project], items: [], selected: null })));
  const desktop = await launch();
  const { page } = desktop;
  const sent = [];
  let pendingPick = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind) sent.push(command.kind);
      if (command.kind === "addProject") {
        const current = pendingPick;
        pendingPick = Promise.withResolvers();
        current.resolve(result => client.send(JSON.stringify({ kind: "projectPicked", ...result })));
        return;
      }
      server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  await page.evaluate(() => {
    const original = window.fetch;
    window.finishPick = undefined;
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/pick_project_folder") {
        return original(resource, request);
      }
      return new Promise(resolve => {
        window.finishPick = value => resolve(new Response(JSON.stringify(value), {
          headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
        }));
      });
    };
  });
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.getByRole("textbox", { name: "Message" });
  const files = page.getByRole("button", { name: "Files", exact: true });
  const panel = page.locator("#file-viewer");
  const open = panel.getByRole("button", { name: "Open project", exact: true });
  const draft = "Keep this unsent draft";
  await files.waitFor();
  assert.equal((await files.innerText()).trim(), "");
  assert.ok(await files.locator("svg").isVisible());
  assert.equal(await files.getAttribute("title"), "Files (Ctrl+Alt+B)");
  assert.equal(await files.getAttribute("aria-keyshortcuts"), "Control+Alt+B");
  await prompt.fill(draft);
  await files.click();
  await open.waitFor();
  await panel.getByText("Open a project to browse files and preview their contents.", { exact: true }).waitFor();
  assert.equal(await files.getAttribute("aria-pressed"), "true");
  assert.ok(await panel.locator("#file-options").isHidden());
  assert.equal(await page.locator("#project-files").isVisible(), false);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../files-empty.png"), scale: "css" });
  }

  for (const failed of [false, true]) {
    await open.click();
    await panel.getByText("Choose a folder in the dialog.", { exact: true }).waitFor();
    assert.ok(await open.isDisabled());
    if (failed) {
      const picked = pendingPick.promise;
      await page.evaluate(selected => { window.finishPick(selected); }, join(profile, "Missing"));
      (await picked)({ project: null, failed: true });
    } else {
      await page.evaluate(() => { window.finishPick(null); });
    }
    await page.waitForFunction(() => !document.querySelector("#files-open-project").disabled);
    if (failed) await panel.getByText("Couldn’t open project. Choose another folder.", { exact: true }).waitFor();
    else assert.ok(await panel.locator("#files-project-status").isHidden());
    assert.equal(await prompt.inputValue(), draft);
    assert.ok(await panel.isVisible());
  }

  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  assert.ok(await panel.evaluate(node => node.contains(document.activeElement)));
  await open.press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert.ok(await files.evaluate(node => node === document.activeElement));
  await files.press("Control+Alt+b");
  await open.waitFor();
  assert.ok(await open.evaluate(node => node === document.activeElement));
  await open.click();
  await panel.getByText("Choose a folder in the dialog.", { exact: true }).waitFor();
  const picked = pendingPick.promise;
  await page.evaluate(selected => { window.finishPick(selected); }, project.path);
  (await picked)({ project: { id: project.id, name: project.name }, failed: false });
  const note = panel.getByRole("treeitem", { name: "note.txt", exact: true });
  await note.waitFor();
  assert.ok(await open.isHidden());
  await note.click();
  await panel.locator("#file-source").getByText("Local preview contents", { exact: true }).waitFor();
  await panel.getByRole("textbox", { name: "Filter files" }).focus();
  await note.waitFor();
  await note.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("nav .chat").filter({ hasText: draft }).click();
  assert.equal(await prompt.inputValue(), draft);
  assert.ok(await files.isVisible());
  assert.equal(sent.filter(kind => kind === "addProject").length, 2);
  assert.equal(sent.includes("ask"), false);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
