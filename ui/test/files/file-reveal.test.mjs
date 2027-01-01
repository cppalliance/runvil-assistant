import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("reveal only the open project file from a mention, filtered result or approved Read", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, launch, fixture } = await session(t);
  const root = join(profile, "Runvil");
  const notes = "/project/src/lib/notes.txt";
  const guide = "/project/docs/pages/guide.md";
  const moved = join(root, "moved", "notes.txt");
  await mkdir(join(root, "moved"), { recursive: true });
  await writeFile(moved, "Before moving");
  await mkdir(join(root, "src", "lib"), { recursive: true });
  await mkdir(join(root, "docs", "pages"), { recursive: true });
  await writeFile(join(root, "src", "lib", "notes.txt"), "Local preview");
  await writeFile(join(root, "notes.txt"), "Wrong file");
  await writeFile(join(root, "docs", "pages", "guide.md"), "# Guide\n");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }], selected: 0,
    items: [{ text: "Discuss", model: "openrouter/vendor/fixture", project: "demo" }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const lists = [], previews = [];
  const docs = Promise.withResolvers();
  const listing = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let hold;
    client.onMessage(frame => {
      const { kind, id, path } = JSON.parse(frame);
      if (kind === "listFolder") {
        lists.push(path);
        if (path === "/project/docs") hold = id;
        if (path === "/project/moved") {
          listing.resolve(() => server.send(frame));
          return;
        }
      }
      if (kind === "previewFile") previews.push(path);
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "folder" && event.id === hold) docs.resolve(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Discuss");
  const prompt = page.locator("#prompt");
  const panel = page.locator("#file-viewer");
  const reveal = panel.getByRole("button", { name: "Reveal open file in tree" });
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  const focused = target => target.evaluate(el => el === document.activeElement);
  const treeFile = path => panel.getByRole("treeitem", { selected: true }).and(panel.getByTitle(path, { exact: true }));
  await page.locator("#source").setInputFiles({
    name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Attachment"),
  });
  await page.locator("#selected .open-file").click();
  await panel.getByText("Attachment", { exact: true }).waitFor();
  assert.ok(await reveal.isHidden());
  await page.keyboard.press("Escape");

  await prompt.fill("Discuss @src/lib/notes");
  await page.getByRole("listbox", { name: "Files" }).getByTitle("src/lib/notes.txt").waitFor();
  await prompt.press("Enter");
  fixture.requestCommands({ path: guide });
  await prompt.press("Enter");
  await page.getByRole("region", { name: "Permission requested · Read" }).getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done");
  await page.getByText(/^Worked for /).click();
  await page.locator(".tool-group > summary").click();
  await page.getByText("Completed · Read", { exact: true }).click();
  const read = page.getByRole("button", { name: guide, exact: true });
  const mention = page.locator(".question .file-reference").filter({ hasText: "notes.txt" });
  await prompt.fill("Keep this draft");
  await mention.click();
  await panel.getByText("Local preview", { exact: true }).waitFor();
  assert.deepEqual(lists, ["/project", "/project"]);
  await reveal.press("Enter");
  await treeFile(notes).waitFor();
  assert.ok(await focused(treeFile(notes)));
  assert.deepEqual(lists, ["/project", "/project", "/project/src", "/project/src/lib"]);
  assert.deepEqual(previews, [notes]);

  // Opening a preview preserves the filtered tree. Reveal locates it in the full tree.
  await filter.fill("src/lib/notes");
  const match = panel.getByRole("treeitem", { name: "src/lib/notes.txt" });
  await match.click();
  await reveal.waitFor();
  assert.ok(await match.isVisible());
  assert.equal(await filter.inputValue(), "src/lib/notes");
  assert.ok(await panel.getByText("Local preview", { exact: true }).isVisible());
  await match.focus();
  await match.press("Enter");
  await reveal.click();
  assert.ok(await focused(treeFile(notes)));
  assert.equal(await filter.inputValue(), "");
  assert.equal(lists.length, 4);

  // A later user action wins while the first ancestor listing is in flight.
  await read.click();
  await reveal.click();
  const release = await docs.promise;
  await filter.fill("notes");
  release();
  await panel.getByTitle("/project/docs/pages", { exact: true }).waitFor({ state: "attached" });
  assert.ok(await focused(filter));
  assert.equal(await filter.inputValue(), "notes");
  assert.equal(lists.at(-1), "/project/docs");

  await read.click();
  await reveal.waitFor();
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  assert.ok(await reveal.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-reveal.png"), scale: "css" });
  }
  await reveal.press("Enter");
  await treeFile(guide).waitFor();
  assert.ok(await focused(treeFile(guide)));
  assert.equal(await filter.inputValue(), "");
  assert.equal(await panel.getByRole("treeitem", { selected: true }).count(), 1);
  assert.equal(await panel.getByRole("treeitem", { name: "src" }).getAttribute("aria-expanded"), "true");
  assert.deepEqual(lists, ["/project", "/project", "/project/src", "/project/src/lib", "/project/docs", "/project/docs/pages"]);
  assert.deepEqual(previews, [notes, notes, notes, guide, guide]);

  // Remove a different notes.txt after preview, before its directory is listed.
  await filter.fill("moved/notes");
  await panel.getByRole("treeitem", { name: "moved/notes.txt", exact: true }).click();
  await reveal.click();
  const resume = await listing.promise;
  await unlink(moved);
  resume();
  await panel.getByText("File not found: /project/moved/notes.txt", { exact: true }).waitFor();
  assert.ok(await focused(filter));
  assert.equal(await panel.getByRole("treeitem", { selected: true }).count(), 0);
  assert.deepEqual(previews, [notes, notes, notes, guide, guide, "/project/moved/notes.txt"]);
  await page.keyboard.press("Escape");
  await panel.getByRole("heading", { name: "Guide", exact: true }).waitFor();
  assert.equal(await panel.getByRole("tab", { name: "guide.md", exact: true }).getAttribute("aria-selected"), "true");
  await panel.getByRole("button", { name: "Close tab", exact: true }).click();
  await panel.getByText("Local preview", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "Close tab", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  assert.ok(await focused(read));
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.equal(fixture.exchanges.length, 2);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[1].messages), /Local preview|Wrong file/);
  await desktop.close(true);
});
