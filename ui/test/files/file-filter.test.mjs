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
