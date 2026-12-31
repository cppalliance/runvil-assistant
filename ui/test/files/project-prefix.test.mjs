import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("find a known project path beyond the first twelve matches without sharing a file", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const folder = "Project Notes", file = "Guide [A] (v2).txt";
  const relative = folder + "/" + file, path = "/project/" + relative;
  const root = join(profile, "Runvil");
  // Shorter matches sort before the requested file in the ordinary fragment search.
  for (let i = 0; i < 13; i++) {
    const dir = join(root, "A-" + i);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, file), "private decoy");
  }
  await mkdir(join(root, folder, ".GiT"), { recursive: true });
  await writeFile(join(root, folder, ".GiT", file), "private metadata");
  await writeFile(join(root, folder, "Other " + file), "private sibling");
  await writeFile(join(root, folder, file), "local preview");
  await mkdir(join(profile, "Outside"));
  await writeFile(join(profile, "Outside", file), "private external");
  await symlink(join(profile, "Outside"), join(root, "linked"), "junction");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Inspect", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }],
  })));

  const { page, close } = await launch();
  const previews = [], searches = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const m = JSON.parse(frame);
      if (m.kind === "previewFile") previews.push(m.path);
      if (m.kind === "findFiles") searches.push(m.query);
      server.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#project-name").getByText("Runvil").waitFor();
  await chooseModel(page);
  const prompt = page.locator("#prompt");
  const panel = page.locator("#file-viewer");
  const filter = panel.getByRole("textbox", { name: "Filter files" });
  const items = panel.getByRole("treeitem");
  await page.locator("#toggle-panel").click();
  await filter.fill("Guide");
  await items.nth(11).waitFor();
  assert.equal(await items.count(), 12);
  assert.ok((await items.allTextContents()).every(name => name.startsWith("A-")));
  await filter.fill("/project/Project Notes/.GiT/Gui");
  await panel.getByText("No matching files").waitFor();
  await filter.fill("/project/linked/Gui");
  await panel.getByText("Unable to search files").waitFor();
  // The folder now exceeds the tree's 1,000-entry limit, including .GiT.
  for (let start = 0; start < 998; start += 50) {
    const length = Math.min(50, 998 - start);
    await Promise.all(Array.from({ length }, (_, i) =>
      writeFile(join(root, folder, "other-" + (start + i)), "")));
  }
  await filter.fill(path);
  await panel.getByRole("treeitem", { name: relative, exact: true }).waitFor();
  assert.equal(await items.count(), 1);
  assert.deepEqual(previews, []);
  assert.equal(await prompt.inputValue(), "Inspect");
  assert.equal(fixture.exchanges.length, 0);
  await filter.press("Enter");
  const source = page.locator("#file-source");
  await source.waitFor();
  assert.equal(await source.textContent(), "local preview");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });

  await writeFile(join(root, folder, file), "approved text");
  const menu = page.getByRole("listbox", { name: "Files" });
  await prompt.fill("Inspect @/project/Project Notes/Gui");
  const option = menu.getByRole("option", { selected: true });
  await option.waitFor();
  assert.equal(await option.getAttribute("title"), relative);
  assert.equal(await menu.getByRole("option").count(), 1);
  await prompt.press("Enter");
  await menu.waitFor({ state: "hidden" });
  const draft = "Inspect [Guide \\[A\\] (v2).txt](/project/Project Notes/Guide [A] (v2\\).txt) ";
  assert.equal(await prompt.inputValue(), draft);
  assert.deepEqual(searches, ["Guide", "/project/Project Notes/.GiT/Gui", "/project/linked/Gui", path, "/project/Project Notes/Gui"]);
  assert.deepEqual(previews, [path]);
  assert.equal(fixture.exchanges.length, 0);

  fixture.requestCommands({ path });
  await prompt.press("Enter");
  const card = page.getByRole("region", { name: "Permission requested · Read" });
  await card.getByText(path, { exact: true }).waitFor();
  assert.equal(await page.locator(".user-message").getByTitle(path).textContent(), file);
  assert.equal(fixture.exchanges.length, 1);
  const first = JSON.stringify(fixture.exchanges[0].messages);
  assert.ok(first.includes(JSON.stringify(draft.trim()).slice(1, -1)));
  assert.doesNotMatch(first, /local preview|approved text|private (decoy|metadata|external|sibling)|A-0\//);
  await card.getByRole("button", { name: "Allow once", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const next = JSON.stringify(fixture.exchanges.at(-1).messages);
  assert.match(next, /approved text/);
  assert.doesNotMatch(next, /local preview|private (decoy|metadata|external|sibling)/);
  fixture.finish(" done");
  await page.getByText("Hello done").waitFor();
  assert.deepEqual(previews, [path]);
  assert.equal(fixture.exchanges.length, 2);
  await close(true);
});
