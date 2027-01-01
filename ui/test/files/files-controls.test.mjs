import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
const width = locator => locator.evaluate(node => node.getBoundingClientRect().width);

test("Files shortcuts respect dialogs and input guards, reveal a selected chat and reset on restart", options, async t => {
  const { profile, fixture, launch } = await session(t);
  await seed(profile);
  let desktop = await launch(), page = desktop.page;
  const commands = [];
  await observe(page, commands);
  await page.setViewportSize({ width: 1600, height: 900 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  await prompt.click();
  for (const [code, key, shiftKey] of [["KeyP", "p", false], ["KeyF", "F", true]]) {
    for (const guarded of [{ isComposing: true }, { repeat: true }]) {
      await prompt.evaluate((node, event) => node.dispatchEvent(new KeyboardEvent("keydown", event)), {
        code, key, ctrlKey: true, shiftKey, bubbles: true, cancelable: true, ...guarded,
      });
      assert.ok(await panel.isHidden());
    }
  }
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.waitFor();
  await page.keyboard.press("Control+p");
  await page.keyboard.press("Control+Shift+f");
  assert.ok(await panel.isHidden());
  assert.ok(await settings.isVisible());
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
  await settings.getByRole("combobox", { name: "Appearance" }).selectOption("light");
  await page.keyboard.press("Escape");
  await prompt.click();
  await page.keyboard.press("Control+Shift+f");
  const exit = panel.getByRole("button", { name: "Exit full view", exact: true });
  await exit.waitFor();
  await panel.getByRole("treeitem", { name: "alpha.txt", exact: true }).click();
  await panel.locator("#file-source").getByText("Alpha local preview", { exact: true }).waitFor();
  await capture(page, "files-full-light");
  await page.locator("nav .chat").filter({ hasText: "Review alpha" }).click();
  await panel.waitFor({ state: "hidden" });
  assert.ok(await prompt.isVisible());
  assert.equal(await prompt.inputValue(), "Review alpha");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await exit.waitFor();
  await page.setViewportSize({ width: 390, height: 760 });
  await panes(page);
  await capture(page, "files-full-narrow-light");
  await exit.click();
  await panes(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await panel.getByRole("button", { name: "Enter full view", exact: true }).click();
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
  desktop = await launch(); page = desktop.page;
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("button", { name: "Enter full view", exact: true }).waitFor();
  assert.ok(await page.locator("main").isVisible());
  assert.equal(await page.locator("#prompt").inputValue(), "Review alpha");
  await desktop.close(true);
});

async function seed(profile, selected = true) {
  const root = join(profile, "Example");
  await mkdir(root);
  await writeFile(join(root, "alpha.txt"), "Alpha local preview");
  await writeFile(join(root, "broken.bin"), Buffer.from([0, 255]));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: selected ? [{ text: "Review alpha", project: "demo", model: "openrouter/vendor/fixture" }] : [],
    selected: selected ? 0 : null,
    projects: [{ id: "demo", name: "Example", path: toNamespacedPath(root) }],
  })));
}

test("Search project files uses the project picker and retains failed and attachment previews", options, async t => {
  const { profile, fixture, launch } = await session(t);
  await seed(profile, false);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  let pendingPick = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (command.kind === "addProject") {
        const current = pendingPick;
        pendingPick = Promise.withResolvers();
        current.resolve(result => client.send(JSON.stringify({ kind: "projectPicked", ...result })));
      } else server.send(frame);
    });
  });
  await page.reload();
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
  await page.setViewportSize({ width: 1200, height: 800 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  await prompt.fill("Keep the projectless draft");
  await prompt.press("Control+p");
  const open = panel.getByRole("button", { name: "Open project", exact: true });
  await open.waitFor();
  assert.ok(await panel.getByRole("textbox", { name: "Filter files" }).isHidden());
  assert.equal(commands.some(command => command.kind === "findFiles"), false);
  await open.click();
  await panel.getByText("Choose a folder in the dialog.", { exact: true }).waitFor();
  await page.evaluate(() => { window.finishPick(null); });
  await page.waitForFunction(() => !document.querySelector("#files-open-project").disabled);
  assert.equal(await prompt.inputValue(), "Keep the projectless draft");
  await open.click();
  await panel.getByText("Choose a folder in the dialog.", { exact: true }).waitFor();
  const picked = pendingPick.promise;
  await page.evaluate(selected => { window.finishPick(selected); }, join(profile, "Example"));
  (await picked)({ project: { id: "demo", name: "Example" }, failed: false });
  await panel.getByRole("treeitem", { name: "broken.bin", exact: true }).waitFor();
  await page.keyboard.press("Control+p");
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  assert.ok(await filter.evaluate(node => node === document.activeElement));
  await filter.fill("broken");
  await panel.getByRole("treeitem", { name: "broken.bin", exact: true }).waitFor();
  await filter.press("ArrowDown");
  await page.keyboard.press("Enter");
  const failed = panel.locator("#file-loading");
  await failed.getByRole("button", { name: "Retry preview", exact: true }).waitFor();
  assert.equal(await failed.evaluate(node => node.firstChild?.textContent), "Only UTF-8 text, PNG, and JPEG files can be previewed.");
  const reads = commands.filter(command => command.kind === "previewFile").length;
  await page.keyboard.press("Control+p");
  assert.ok(await failed.isVisible());
  await filter.press("Escape");
  assert.ok(await failed.isVisible());
  assert.equal(commands.filter(command => command.kind === "previewFile").length, reads);
  await page.locator("#source").setInputFiles({ name: "snapshot.txt", mimeType: "text/plain", buffer: Buffer.from("Original attachment snapshot") });
  await page.getByRole("button", { name: "Open file snapshot.txt", exact: true }).click();
  await panel.locator("#file-source").getByText("Original attachment snapshot", { exact: true }).waitFor();
  await page.keyboard.press("Control+p");
  assert.ok(await filter.evaluate(node => node === document.activeElement));
  assert.equal(await panel.locator("#file-source").textContent(), "Original attachment snapshot");
  assert.equal(commands.filter(command => command.kind === "previewFile").length, reads);
  await page.locator("nav .chat").filter({ hasText: "Keep the projectless draft" }).click();
  assert.equal(await prompt.inputValue(), "Keep the projectless draft");
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

async function observe(page, commands, approvals = []) {
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const message = JSON.parse(frame);
      if (message.kind === "turn" && message.event.kind === "permission") approvals.push(message);
      client.send(frame);
    });
  });
  await page.reload();
}

test("Changing projects during filename search cannot show old project matches", options, async t => {
  const { profile, fixture, launch } = await session(t);
  await seed(profile);
  const other = join(profile, "Other");
  await mkdir(other);
  await writeFile(join(other, "beta.txt"), "Other project preview");
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "First draft", project: "demo", model: "" }, { text: "Other draft", project: "other", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Example", path: toNamespacedPath(join(profile, "Example")) },
      { id: "other", name: "Other", path: toNamespacedPath(other) }],
  })));
  const desktop = await launch(), { page } = desktop;
  const held = Promise.withResolvers(), commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let delayed;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (command.kind === "findFiles" && command.query === "alpha") delayed = command.id;
      server.send(frame);
    });
    server.onMessage(frame => {
      const message = JSON.parse(frame);
      if (message.kind === "fileMatches" && message.id === delayed) held.resolve(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1200, height: 800 });
  const panel = page.locator("#file-viewer"), filter = panel.getByRole("textbox", { name: "Filter files" });
  await page.locator("#prompt").press("Control+p");
  await filter.fill("alpha");
  const release = await held.promise;
  await page.locator("nav .chat").filter({ hasText: "Other draft" }).click();
  await page.locator("#prompt").press("Control+p");
  await panel.getByRole("treeitem", { name: "beta.txt", exact: true }).waitFor();
  release();
  await filter.fill("beta");
  await panel.getByRole("treeitem", { name: "beta.txt", exact: true }).waitFor();
  assert.equal(await panel.getByRole("treeitem", { name: "alpha.txt", exact: true }).count(), 0);
  await filter.press("ArrowDown");
  await page.keyboard.press("Enter");
  await panel.locator("#file-source").getByText("Other project preview", { exact: true }).waitFor();
  assert.equal(await page.locator("#prompt").inputValue(), "Other draft");
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

async function panes(page) {
  const panel = await page.locator("#file-viewer").boundingBox();
  const preview = await page.locator("#file-preview-pane").boundingBox();
  const tree = await page.locator("#project-files").boundingBox();
  assert.ok(panel && preview && tree);
  assert.ok(preview.width > 0 && tree.width > 0);
  assert.ok(preview.x + preview.width <= tree.x + 1, "Preview stays left of the tree");
  assert.ok(panel.x >= -1 && panel.x + panel.width <= await page.evaluate(() => innerWidth) + 1);
}

async function capture(page, name) {
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), scale: "css" });
  }
}

test("Files full view restores its split and keeps the same draft and pending approval", options, async t => {
  const { profile, fixture, launch } = await session(t);
  await seed(profile);
  const desktop = await launch(), { page } = desktop;
  const commands = [], approvals = [];
  await observe(page, commands, approvals);
  await page.setViewportSize({ width: 1600, height: 900 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  const source = panel.locator("#file-source"), tree = panel.locator("#project-files");
  const outer = page.getByRole("separator", { name: "Resize Files panel", exact: true });
  const inner = page.getByRole("separator", { name: "Resize file tree", exact: true });
  const enter = panel.getByRole("button", { name: "Enter full view", exact: true });
  const exit = panel.getByRole("button", { name: "Exit full view", exact: true });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Review alpha");
  fixture.requestCommands({ path: "/project/alpha.txt" });
  await prompt.press("Enter");
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  const identity = structuredClone(approvals.at(-1));
  const before = consequential(commands).length, exchanges = fixture.exchanges.length;
  await prompt.fill("Keep this unsent follow-up");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await tree.getByRole("treeitem", { name: "alpha.txt", exact: true }).click();
  await source.getByText("Alpha local preview", { exact: true }).waitFor();
  await outer.press("Home");
  await outer.press("ArrowLeft");
  const splitWidth = await width(panel);
  await enter.click();
  await exit.waitFor();
  assert.ok(await page.locator("main").evaluate(node => node.inert));
  assert.ok(await page.locator("#sidebar").isVisible());
  const sidebarBox = await page.locator("#sidebar").boundingBox(), fullBox = await panel.boundingBox();
  assert.ok(Math.abs(fullBox.x - sidebarBox.x - sidebarBox.width) <= 1);
  assert.ok(Math.abs(fullBox.x + fullBox.width - 1600) <= 1, "Full view covers the workspace beside the sidebar");
  assert.ok(await outer.isHidden());
  assert.ok(await inner.isVisible());
  assert.ok(await width(panel) > splitWidth + 500);
  await panes(page);
  const treeWidth = await width(tree);
  await inner.press("ArrowLeft");
  assert.ok(await width(tree) > treeWidth);
  await capture(page, "files-full-dark");
  await page.keyboard.press("Control+Alt+b");
  await panel.waitFor({ state: "hidden" });
  assert.ok(await prompt.isVisible());
  await page.keyboard.press("Control+Alt+b");
  await exit.waitFor();
  assert.equal(await source.textContent(), "Alpha local preview");
  await page.keyboard.press("Control+p");
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  assert.ok(await filter.evaluate(node => node === document.activeElement));
  assert.ok(await exit.isVisible());
  assert.equal(await source.textContent(), "Alpha local preview");
  await filter.fill("alpha");
  await tree.getByRole("treeitem", { name: "alpha.txt", exact: true }).waitFor();
  await filter.press("Escape");
  assert.equal(await filter.inputValue(), "");
  assert.equal(await source.textContent(), "Alpha local preview");
  await exit.click();
  assert.ok(Math.abs(await width(panel) - splitWidth) <= 1, "Exit restores the stored split pixels");
  await outer.press("End");
  const wideSplit = await width(panel);
  await enter.click();
  await page.setViewportSize({ width: 1050, height: 760 });
  await exit.click();
  assert.ok(await width(panel) < wideSplit);
  assert.ok(await width(page.locator("main")) >= 319);
  await panes(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForFunction(expected => Math.abs(document.querySelector("#file-viewer").getBoundingClientRect().width - expected) <= 1, wideSplit);
  await enter.click();
  await page.keyboard.press("Control+Alt+a");
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Keep this unsent follow-up");
  assert.equal(consequential(commands).length, before);
  assert.equal(fixture.exchanges.length, exchanges);
  assert.deepEqual(approvals.at(-1), identity);
  await page.keyboard.press("Control+Alt+b");
  await exit.waitFor();
  await panel.getByRole("button", { name: "Close tab", exact: true }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await enter.waitFor();
  assert.equal(await source.textContent(), "");
  await page.keyboard.press("Control+Shift+f");
  await exit.waitFor();
  await exit.press("Control+w");
  await panel.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await enter.waitFor();
  await page.keyboard.press("Control+Shift+f");
  await exit.waitFor();
  await page.keyboard.press("Control+Shift+f");
  await enter.waitFor();
  assert.equal(consequential(commands).length, before);
  assert.deepEqual(approvals.at(-1), identity);
  assert.equal(await prompt.inputValue(), "Keep this unsent follow-up");
  await desktop.close(true);
});
