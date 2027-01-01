import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("pinned tabs survive targeted bulk closes but explicit close and Close all retain their meaning", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project"); await mkdir(root); await mkdir(join(profile, "state"));
  for (const name of ["a", "b", "c", "d"]) await writeFile(join(root, name + ".txt"), "Project " + name);
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ project: "project", text: "Keep this draft", model: "" }], selected: 0,
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop, commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this draft"
    && document.querySelector("#connection")?.textContent === "");
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  const tabs = panel.getByRole("tab"), tab = name => panel.getByRole("tab", { name: name + ".txt", exact: true });
  const menu = page.getByRole("menu", { name: "Tab actions", exact: true });
  const reads = () => commands.filter(command => command.kind === "previewFile").length;
  const action = async (name, label) => {
    await tab(name).press("Shift+F10");
    await menu.getByRole("menuitem", { name: label, exact: true }).click();
  };
  await prompt.evaluate(node => node.setSelectionRange(3, 8, "backward"));
  await page.locator("#toggle-panel").click();
  for (const name of ["a", "b", "c", "d", "a"]) {
    await panel.getByRole("treeitem", { name: name + ".txt", exact: true }).click();
    await source.getByText("Project " + name, { exact: true }).waitFor();
  }
  const count = reads(), content = await source.evaluateHandle(node => node.firstChild);
  await action("a", "Pin tab"); await action("c", "Pin tab");
  assert.deepEqual(await tabs.allTextContents(), ["a.txt", "b.txt", "c.txt", "d.txt"]);
  assert.equal(await tab("a").getAttribute("aria-selected"), "true");
  assert.equal(await tab("c").getAttribute("aria-description"), "Pinned tab");
  assert.ok(await source.evaluate((node, original) => node.firstChild === original, content));
  assert.equal(reads(), count);
  await action("b", "Close unpinned tabs to right");
  assert.deepEqual(await tabs.allTextContents(), ["a.txt", "b.txt", "c.txt"]);
  assert.equal(reads(), count);
  await tab("b").press("Shift+F10");
  assert.ok(await menu.getByRole("menuitem", { name: "Close other unpinned tabs", exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  for (const width of [1121, 390]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height: 758 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await tab("a").press("Shift+F10");
    await menu.getByRole("menuitem", { name: "Unpin tab", exact: true }).waitFor();
    const box = await menu.boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= 759);
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `pinned-tabs-${theme}-${width}.png`), scale: "css" });
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1121, height: 758 });
  await action("a", "Unpin tab"); await action("b", "Close other unpinned tabs");
  await source.getByText("Project b", { exact: true }).waitFor();
  assert.deepEqual(await tabs.allTextContents(), ["b.txt", "c.txt"]);
  await action("c", "Close tab");
  await page.keyboard.press("Control+Shift+t"); await source.getByText("Project c", { exact: true }).waitFor();
  assert.equal(await tab("c").getAttribute("aria-description"), null);
  await action("c", "Pin tab"); await tab("c").press("Control+w");
  await page.keyboard.press("Control+Shift+t"); await source.getByText("Project c", { exact: true }).waitFor();
  assert.equal(await tab("c").getAttribute("aria-description"), null);
  await action("b", "Pin tab"); await action("c", "Pin tab");
  await action("b", "Close all tabs…");
  const review = page.getByRole("dialog", { name: "Close 2 tabs?", exact: true });
  await review.getByText(/including pinned tabs/).waitFor();
  // A selection-only update preserves the captured set. Native modality must
  // keep focus inside the review even when preview activation tries to focus.
  await tab("b").evaluate(node => node.click());
  await source.getByText("Project b", { exact: true }).waitFor();
  assert.ok(await review.isVisible());
  assert.ok(await review.evaluate(node => node.contains(document.activeElement)));
  await review.getByRole("button", { name: "Close all tabs", exact: true }).click();
  assert.equal(await tabs.count(), 0);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    ["Keep this draft", 3, 8, "backward"]);
  assert.equal(commands.some(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)), false);
  assert.equal(fixture.exchanges.length, 0);
  await content.dispose(); await desktop.close(true);
});

test("Close all confirms exact previews, preserves cancellation and reopens snapshots after Files closes", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project"); await mkdir(root); await mkdir(join(profile, "state"));
  await writeFile(join(root, "same.txt"), "Project original");
  await writeFile(join(root, "late.txt"), "Late response");
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ project: "project", text: "Keep this draft", model: "" }], selected: 0,
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop, commands = [];
  const held = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer(); let delayed;
    client.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "previewFile" && command.path === "/project/late.txt") delayed = command.id;
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "filePreview" && event.id === delayed) held.resolve(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this draft"
    && document.querySelector("#connection")?.textContent === "");
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  const tabs = panel.getByRole("tab"), menu = page.getByRole("menu", { name: "Tab actions", exact: true });
  const dialog = page.getByRole("dialog", { name: /^Close \d+ tabs\?$/ });
  const reads = () => commands.filter(command => command.kind === "previewFile").length;
  await prompt.evaluate(node => node.setSelectionRange(3, 8));
  await page.locator("#toggle-panel").click();
  await panel.getByRole("treeitem", { name: "same.txt", exact: true }).click();
  await source.getByText("Project original", { exact: true }).waitFor();
  await page.locator("#source").setInputFiles({ name: "same.txt", mimeType: "text/plain", buffer: Buffer.from("Immutable snapshot") });
  const owner = page.locator("#selected").getByRole("button", { name: "Open file same.txt", exact: true });
  await owner.click(); await source.getByText("Immutable snapshot", { exact: true }).waitFor();
  const count = reads();
  for (const escape of [false, true]) {
    if (escape) await tabs.first().press("Shift+F10"); else await tabs.first().click({ button: "right" });
    const closeAll = menu.getByRole("menuitem", { name: "Close all tabs…", exact: true });
    if (!escape) {
      await closeAll.focus();
      await page.keyboard.down("Enter");
      await dialog.waitFor();
      await page.keyboard.down("Enter");
      assert.equal(await dialog.isVisible(), true, "first lazy dialog cannot consume a held opening key");
      assert.equal(await tabs.count(), 2);
      await page.keyboard.up("Enter");
    } else await closeAll.click();
    await dialog.waitFor();
    assert.ok(await dialog.getByRole("button", { name: "Cancel", exact: true }).evaluate(node => node === document.activeElement));
    assert.match(await dialog.textContent(), /Closes every preview, including pinned tabs, without changing your files or draft/);
    assert.equal(await tabs.count(), 2); assert.equal(reads(), count);
    if (escape) await page.keyboard.press("Escape"); else await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await tabs.first().evaluate(node => node === document.activeElement));
    assert.equal(await source.textContent(), "Immutable snapshot");
  }
  await page.getByRole("button", { name: "Enter full view", exact: true }).click();
  await tabs.first().press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Close all tabs…", exact: true }).click();
  const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const bounds = await dialog.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1
        && bounds.y + bounds.height <= 759, JSON.stringify(bounds));
      assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `close-all-${theme}-${width}.png`), scale: "css" });
    }
  }
  await page.evaluate(theme => {
    if (theme === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, originalTheme);
  await page.setViewportSize({ width: 1121, height: 758 });
  await dialog.getByRole("button", { name: "Close all tabs", exact: true }).focus();
  await page.keyboard.down("Enter"); await panel.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await tabs.count(), 0); assert.equal(reads(), count);
  assert.ok(await owner.evaluate(node => node === document.activeElement));
  assert.equal(await page.locator("main").evaluate(node => node.inert), false);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep this draft", 3, 8]);
  await page.keyboard.press("Control+Shift+t"); await source.getByText("Immutable snapshot", { exact: true }).waitFor();
  assert.equal(reads(), count, "same-name snapshot reopen never reads a project path");
  await writeFile(join(root, "same.txt"), "Project changed");
  await page.keyboard.press("Control+Shift+t"); await source.getByText("Project changed", { exact: true }).waitFor();
  assert.equal(reads(), count + 1);

  await panel.getByRole("treeitem", { name: "late.txt", exact: true }).click();
  const release = await held.promise, pendingReads = reads();
  await tabs.last().click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Close all tabs…", exact: true }).click();
  await dialog.getByRole("button", { name: "Close all tabs", exact: true }).click();
  await panel.waitFor({ state: "hidden" }); release();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await panel.isVisible(), false); assert.equal(await tabs.count(), 0); assert.equal(reads(), pendingReads);
  assert.equal(await source.textContent(), "");
  assert.equal(commands.some(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)), false);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("tab actions close only their chosen previews and reopen exact files and snapshots", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project");
  await mkdir(root);
  for (const name of ["a", "b", "c", "d"]) await writeFile(join(root, name + ".txt"), "Project " + name);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ project: "project", text: "Keep this draft", model: "" }], selected: 0,
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this draft"
    && document.querySelector("#connection")?.textContent === "");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const panel = page.locator("#file-viewer");
  const source = panel.locator("#file-source");
  const tabs = panel.getByRole("tablist", { name: "Open files" });
  const menu = page.getByRole("menu", { name: "Tab actions", exact: true });
  const tab = name => tabs.getByRole("tab", { name: name + ".txt", exact: true });
  const reads = () => commands.filter(command => command.kind === "previewFile").length;
  for (const name of ["a", "b", "c", "d", "a"]) {
    await panel.getByRole("treeitem", { name: name + ".txt", exact: true }).click();
    await source.getByText("Project " + name, { exact: true }).waitFor();
  }
  let count = reads();
  await tab("b").click({ button: "right" });
  await menu.waitFor();
  assert.equal(await tab("a").getAttribute("aria-selected"), "true");
  assert.equal(reads(), count);
  await page.keyboard.press("Escape");
  assert.ok(await tab("b").evaluate(node => node === document.activeElement));
  await tab("b").press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Close tabs to right", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "b.txt"]);
  assert.equal(await tab("a").getAttribute("aria-selected"), "true");
  assert.equal(reads(), count);
  await writeFile(join(root, "d.txt"), "Project d changed");
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("Project d changed", { exact: true }).waitFor();
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("Project c", { exact: true }).waitFor();
  count = reads();
  await tab("b").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Close other tabs", exact: true }).click();
  await source.getByText("Project b", { exact: true }).waitFor();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["b.txt"]);
  assert.equal(reads(), count + 1, "Bulk close may load only the final survivor");
  await tab("b").press("Shift+F10");
  assert.ok(await menu.getByRole("menuitem", { name: "Close other tabs", exact: true }).isDisabled());
  assert.ok(await menu.getByRole("menuitem", { name: "Close tabs to right", exact: true }).isDisabled());
  await page.keyboard.press("Escape");

  await page.locator("#source").setInputFiles({ name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("Separate attachment snapshot") });
  await page.locator("#selected").getByRole("button", { name: "Open file b.txt", exact: true }).click();
  await source.getByText("Separate attachment snapshot", { exact: true }).waitFor();
  assert.equal(await tab("b").count(), 2);
  count = reads();
  await tab("b").last().press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Move tab left", exact: true }).click();
  assert.equal(await tab("b").first().getAttribute("aria-selected"), "true");
  assert.equal(await source.textContent(), "Separate attachment snapshot");
  await tab("b").first().press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Move tab right", exact: true }).click();
  assert.equal(await tab("b").last().getAttribute("aria-selected"), "true");
  assert.equal(reads(), count, "Moving a snapshot never reads its same-named project file");
  await tab("b").first().click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Close other tabs", exact: true }).click();
  await source.getByText("Project b", { exact: true }).waitFor();
  count = reads();
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("Separate attachment snapshot", { exact: true }).waitFor();
  assert.equal(reads(), count, "Snapshot reopen never resolves a same-named project path");
  assert.equal(await page.locator("#prompt").inputValue(), "Keep this draft");
  assert.equal(fixture.exchanges.length, 0);

  await page.setViewportSize({ width: 390, height: 700 });
  await tab("b").last().press("Shift+F10");
  const bounds = await menu.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 700, JSON.stringify(bounds));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-tab-menu.png"), scale: "css" });
  }
  await menu.getByRole("menuitem", { name: "Close tab", exact: true }).click();
  await source.getByText("Project b", { exact: true }).waitFor();
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("Separate attachment snapshot", { exact: true }).waitFor();
  await page.setViewportSize({ width: 1121, height: 758 });
  await tab("b").first().click({ button: "right" });
  await page.locator("#create").click();
  await menu.waitFor({ state: "hidden" });
  assert.equal(await tabs.getByRole("tab").count(), 0);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length, 0);
  await desktop.close(true);
});

test("moving Files tabs preserves the active preview and draft while keyboard cycling and close-right follow their order", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project"); await mkdir(root);
  for (const name of ["a", "b", "c"]) {
    await writeFile(join(root, name + ".txt"), Array.from({ length: 200 }, (_, index) =>
      name + " line " + index + " " + "wide ".repeat(40)).join("\n"));
  }
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ project: "project", text: "Keep this draft", model: "" }], selected: 0,
    projects: [{ id: "project", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop, commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt");
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this draft"
    && document.querySelector("#connection")?.textContent === "");
  await prompt.evaluate(node => node.setSelectionRange(5, 10));
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  const tabs = panel.getByRole("tablist", { name: "Open files" });
  const tab = name => tabs.getByRole("tab", { name: name + ".txt", exact: true });
  const menu = page.getByRole("menu", { name: "Tab actions", exact: true });
  const reads = () => commands.filter(command => command.kind === "previewFile").length;
  for (const name of ["a", "b", "c", "b"]) {
    await panel.getByRole("treeitem", { name: name + ".txt", exact: true }).click();
    await source.getByText(new RegExp("^" + name + " line 0")).waitFor();
  }
  const content = await source.evaluateHandle(node => node.firstChild);
  const position = await source.evaluate(node => { node.scrollTo(50, 600); return [node.scrollLeft, node.scrollTop]; });
  const count = reads();
  await tab("a").click({ button: "right" });
  assert.ok(await menu.getByRole("menuitem", { name: "Move tab left", exact: true }).isDisabled());
  await menu.getByRole("menuitem", { name: "Move tab right", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["b.txt", "a.txt", "c.txt"]);
  assert.equal(await tab("b").getAttribute("aria-selected"), "true");
  assert.ok(await tab("a").evaluate(node => node === document.activeElement));
  await tab("b").press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Move tab right", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "b.txt", "c.txt"]);
  assert.ok(await tab("b").evaluate(node => node === document.activeElement));
  assert.ok(await source.evaluate((node, original) => node.firstChild === original, content));
  assert.deepEqual(await source.evaluate(node => [node.scrollLeft, node.scrollTop]), position);
  assert.equal(reads(), count);
  await page.keyboard.press("Control+Shift+t");
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "b.txt", "c.txt"], "Moving creates no closed-tab history");
  await tab("c").press("Shift+F10");
  assert.ok(await menu.getByRole("menuitem", { name: "Move tab right", exact: true }).isDisabled());
  await menu.getByRole("menuitem", { name: "Move tab left", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "c.txt", "b.txt"]);
  await tab("b").press("Control+Shift+Tab"); await source.getByText(/^c line 0/).waitFor();
  await tab("c").press("ArrowRight"); await source.getByText(/^b line 0/).waitFor();
  await tab("a").press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Close tabs to right", exact: true }).click();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt"]);
  await source.getByText(/^a line 0/).waitFor();
  await page.keyboard.press("Control+Shift+t"); await source.getByText(/^b line 0/).waitFor();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["a.txt", "b.txt"]);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep this draft", 5, 10]);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length, 0);
  assert.equal(fixture.exchanges.length, 0);
  await content.dispose(); await desktop.close(true);
});
