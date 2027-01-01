import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("filter unopened project folders, preview a result and return to the expanded tree", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Runvil");
  const draft = "Preserve this draft";
  await mkdir(join(root, "docs"), { recursive: true });
  await mkdir(join(root, "src"));
  await writeFile(join(root, "docs", "release notes.md"), "# Changes\n");
  await writeFile(join(root, "docs", "release notes draft.md"), "# Draft\n");
  await writeFile(join(root, "src", "main.rs"), "private source");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: draft, project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }],
  })));

  const { page } = await launch();
  const requests = [];
  const held = new Map(["src/main", "docs/release"].map(query => [query, Promise.withResolvers()]));
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    const delayed = new Map();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      requests.push(command);
      if (held.has(command.query)) delayed.set(command.id, held.get(command.query));
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "fileMatches" && delayed.has(event.id)) delayed.get(event.id).resolve(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#project-name").getByText("Runvil").waitFor();
  const prompt = page.locator("#prompt");
  const panel = page.locator("#file-viewer");
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  const clear = panel.getByRole("button", { name: "Clear file filter" });
  const item = name => panel.getByRole("treeitem", { name, exact: true });
  const focused = control => control.evaluate(node => document.activeElement === node);
  await page.locator("#toggle-panel").click();
  await item("src").click();
  await item("main.rs").waitFor();
  await filter.fill("🗂".repeat(65));
  await panel.getByText("Unable to search files").waitFor();
  assert.ok(!requests.some(r => r.kind === "findFiles"));
  await filter.fill("missing");
  await panel.getByText("No matching files").waitFor();
  await filter.fill("/project/docs/release notes.md");
  await item("docs/release notes.md").waitFor();
  assert.ok(await item("docs/release notes draft.md").isHidden());
  assert.ok(!requests.some(r => r.kind === "previewFile"));
  assert.equal(fixture.exchanges.length, 0);
  await filter.fill("src/main");
  const late = await held.get("src/main").promise;
  await clear.click();
  assert.ok(await focused(filter));
  await item("main.rs").waitFor();
  await filter.fill("release notes");
  const notes = item("docs/release notes.md");
  await notes.waitFor();
  late();
  assert.deepEqual(requests.filter(r => r.kind === "listFolder").map(r => r.path), ["/project", "/project/src"]);
  assert.ok(!requests.some(r => r.kind === "previewFile"));
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-filter.png"), scale: "css" });
  }
  await filter.press("ArrowDown");
  assert.ok(await focused(notes));
  await notes.press("ArrowDown");
  assert.ok(await focused(item("docs/release notes draft.md")));
  await filter.click();
  await filter.press("Enter");
  await panel.getByRole("heading", { name: "Changes" }).waitFor();
  assert.ok(await notes.isVisible());
  assert.equal(await filter.inputValue(), "release notes");
  await notes.focus();
  await notes.press("Escape");
  assert.equal(await filter.inputValue(), "");
  assert.ok(await focused(filter));
  assert.equal(await item("src").getAttribute("aria-expanded"), "true");
  assert.equal(await item("docs").getAttribute("aria-expanded"), "false");
  assert.equal(await prompt.inputValue(), draft);

  // A pending filter shares the socket's single search with @ mentions.
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => !document.querySelector("main").inert);
  await filter.fill("docs/release");
  const interrupted = await held.get("docs/release").promise;
  await prompt.fill(draft + " @main");
  const selected = page.getByRole("listbox", { name: "Files" }).getByRole("option", { selected: true });
  await selected.waitFor();
  interrupted();
  await item("main.rs").waitFor();
  assert.equal(await selected.getAttribute("title"), "src/main.rs");
  assert.equal(requests.filter(r => r.kind === "cancelFindFiles").length, 2);
  assert.deepEqual(requests.filter(r => r.kind === "previewFile").map(r => r.path), ["/project/docs/release notes.md"]);
  assert.equal(fixture.exchanges.length, 0);
});

async function typingWindow(t) {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Runvil"), other = join(profile, "Other");
  await mkdir(join(root, "docs"), { recursive: true });
  await mkdir(join(root, "src"));
  await mkdir(other);
  await writeFile(join(root, "docs", "report.md"), "# Report\n");
  await writeFile(join(root, "docs", "report draft.md"), "# Draft report\n");
  await writeFile(join(root, "docs", "Main.rs"), "Case-sensitive filename");
  await writeFile(join(root, "src", "main.rs"), "private source");
  await writeFile(join(root, "📄 notes.txt"), "Unicode filename");
  await writeFile(join(other, "beta.txt"), "Other project preview");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Preserve this draft", project: "demo", model: "" },
      { text: "Other draft", project: "other", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) },
      { id: "other", name: "Other", path: toNamespacedPath(other) }],
  })));
  const desktop = await launch();
  await desktop.page.setViewportSize({ width: 1400, height: 850 });
  return { fixture, desktop, page: desktop.page };
}

test("typing on Files rows starts the filter without activating folders, files or guarded keys", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, desktop, page } = await typingWindow(t);
  const commands = [];
  let rootReads = 0;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (command.kind === "listFolder" && command.path === "/project" && ++rootReads === 1) {
        client.send(JSON.stringify({ kind: "folder", id: command.id, entries: null, error: "Root unavailable" }));
      } else server.send(frame);
    });
    server.onMessage(frame => client.send(frame));
  });
  await page.reload();
  await page.locator("#startup").waitFor({ state: "hidden" });
  await page.locator("#project-name").getByText("Runvil", { exact: true }).waitFor();
  const panel = page.locator("#file-viewer");
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  const item = name => panel.getByRole("treeitem", { name, exact: true });
  const focused = control => control.evaluate(node => node === document.activeElement);
  await page.locator("#prompt").press("Control+p");
  const retry = panel.getByRole("button", { name: "Retry loading files", exact: true });
  await retry.waitFor();
  await retry.press("r");
  assert.equal(await filter.inputValue(), "");
  assert.ok(await focused(retry));
  await retry.press("Enter");
  await item("src").press("ArrowRight");
  await item("main.rs").waitFor();
  await item("main.rs").focus();
  for (const guarded of [
    { key: "r", ctrlKey: true }, { key: "r", altKey: true }, { key: "r", metaKey: true },
    { key: "r", isComposing: true }, { key: "r", repeat: true }, { key: "Dead" },
    { key: "Process" }, { key: "Unidentified" }, { key: "\u0000" },
  ]) {
    await item("main.rs").dispatchEvent("keydown", { bubbles: true, cancelable: true, ...guarded });
    assert.equal(await filter.inputValue(), "");
    assert.ok(await focused(item("main.rs")));
  }
  await item("main.rs").press("Shift+F10");
  await panel.getByRole("menu", { name: "File actions" }).waitFor();
  await page.keyboard.press("r");
  assert.equal(await filter.inputValue(), "");
  await page.keyboard.press("Escape");
  assert.equal(commands.some(command => command.kind === "findFiles"), false);

  await item("docs").press("r");
  assert.equal(await filter.inputValue(), "r");
  assert.ok(await focused(filter));
  assert.deepEqual(await filter.evaluate(node => [node.selectionStart, node.selectionEnd]), [1, 1]);
  await page.keyboard.type("eport");
  assert.equal(await filter.inputValue(), "report");
  await item("docs/report.md").waitFor();
  await item("docs/report draft.md").waitFor();
  assert.equal(await panel.locator('button[data-path="/project/docs"]').getAttribute("aria-expanded"), "false");
  assert.equal(commands.some(command => command.kind === "listFolder" && command.path === "/project/docs"), false);
  assert.equal(commands.some(command => command.kind === "previewFile"), false);
  await filter.press("ArrowDown");
  assert.ok(await focused(item("docs/report.md")));
  await page.keyboard.press("ArrowDown");
  assert.ok(await focused(item("docs/report draft.md")));
  await page.keyboard.press("Enter");
  await panel.getByRole("heading", { name: "Draft report", exact: true }).waitFor();
  assert.deepEqual(commands.filter(command => command.kind === "previewFile").map(command => command.path), ["/project/docs/report draft.md"]);

  await item("docs/report draft.md").press("Shift+M");
  assert.equal(await filter.inputValue(), "M");
  assert.deepEqual(await filter.evaluate(node => [node.selectionStart, node.selectionEnd]), [1, 1]);
  await page.keyboard.type("ain");
  await item("docs/Main.rs").waitFor();
  await item("docs/Main.rs").focus();
  await item("docs/Main.rs").dispatchEvent("keydown", { key: "📄", bubbles: true, cancelable: true });
  assert.equal(await filter.inputValue(), "📄");
  assert.ok(await focused(filter));
  assert.deepEqual(await filter.evaluate(node => [node.selectionStart, node.selectionEnd]), [2, 2]);
  await item("📄 notes.txt").waitFor();
  await filter.press("Escape");
  assert.equal(await filter.inputValue(), "");
  assert.ok(await focused(filter));
  await filter.press("Tab");
  assert.ok(await focused(item("docs")));
  assert.equal(await item("src").getAttribute("aria-expanded"), "true");
  await item("main.rs").press("m");
  assert.equal(await filter.inputValue(), "m");
  await item("src/main.rs").waitFor();
  await filter.press("Escape");
  await filter.press("Tab");
  assert.ok(await focused(item("main.rs")));
  assert.equal(commands.filter(command => command.kind === "previewFile").length, 1);
  assert.equal(await page.locator("#prompt").inputValue(), "Preserve this draft");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("row-started filename searches reject loading activation and recover after failure, Escape and project changes", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, desktop, page } = await typingWindow(t);
  const commands = [];
  const held = new Map(["m", "r"].map(query => [query, Promise.withResolvers()]));
  let attempts = 0;
  let holdProjectSearch = false;
  let canceled;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    const delayed = new Map();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (command.kind === "cancelFindFiles") canceled?.resolve();
      if (command.kind === "findFiles" && command.query === "report" && ++attempts === 1) {
        client.send(JSON.stringify({ kind: "fileMatches", id: command.id, paths: null }));
        return;
      }
      if (command.kind === "findFiles" && (command.query === "m" || (holdProjectSearch && command.query === "r"))) {
        delayed.set(command.id, held.get(command.query));
      }
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "fileMatches" && delayed.has(event.id)) delayed.get(event.id).resolve(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload();
  await page.locator("#startup").waitFor({ state: "hidden" });
  await page.locator("#project-name").getByText("Runvil", { exact: true }).waitFor();
  const panel = page.locator("#file-viewer");
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  const item = name => panel.getByRole("treeitem", { name, exact: true });
  await page.locator("#prompt").press("Control+p");
  await item("docs").press("r");
  await page.keyboard.type("eport");
  await panel.getByText("Unable to search files", { exact: true }).waitFor();
  await filter.press("Enter");
  assert.equal(commands.some(command => command.kind === "previewFile"), false);
  await filter.press("Control+a");
  await page.keyboard.type("report");
  await item("docs/report.md").waitFor();
  assert.equal(attempts, 2, "Retyping the same failed query retries it");
  await item("docs/report.md").press("m");
  await panel.getByText("Searching files…", { exact: true }).waitFor();
  assert.equal(await item("docs/report.md").count(), 0);
  await filter.press("Enter");
  const late = await held.get("m").promise;
  assert.equal(commands.some(command => command.kind === "previewFile"), false);
  canceled = Promise.withResolvers();
  await filter.press("Escape");
  await canceled.promise;
  assert.ok(await filter.evaluate(node => node === document.activeElement));
  late();
  await filter.press("Tab");
  assert.ok(await item("docs").evaluate(node => node === document.activeElement));
  assert.equal(await filter.inputValue(), "");
  assert.equal(await item("src/main.rs").count(), 0);

  holdProjectSearch = true;
  await item("docs").press("r");
  const oldProject = await held.get("r").promise;
  canceled = Promise.withResolvers();
  await page.locator("nav .chat").filter({ hasText: "Other draft" }).click();
  await canceled.promise;
  await page.locator("#prompt").press("Control+p");
  await item("beta.txt").waitFor();
  assert.equal(await filter.inputValue(), "");
  oldProject();
  await item("beta.txt").press("b");
  await item("beta.txt").waitFor();
  assert.equal(await item("docs/report.md").count(), 0);
  await filter.press("Enter");
  await panel.locator("#file-source").getByText("Other project preview", { exact: true }).waitFor();
  assert.deepEqual(commands.filter(command => command.kind === "previewFile").map(command => command.path), ["/project/beta.txt"]);
  assert.equal(await page.locator("#prompt").inputValue(), "Other draft");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
