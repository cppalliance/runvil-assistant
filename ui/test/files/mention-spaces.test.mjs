import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("type spaces in a file mention while leaving dismissed @ text alone", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Runvil");
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "docs", "release notes.md"), "private notes");
  await writeFile(join(root, "docs", "release plan.md"), "private plan");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Discuss ", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const queries = [], effects = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "findFiles") queries.push(command.query);
      if (["ask", "listFolder", "previewFile"].includes(command.kind)) effects.push(command.kind);
      server.send(frame);
    });
  });
  await page.reload();
  await page.locator("#project-name").getByText("Runvil").waitFor();
  await chooseModel(page);
  await page.setViewportSize({ width: 390, height: 758 });
  const prompt = page.getByRole("textbox", { name: "Message" });
  const files = page.getByRole("listbox", { name: "Files" });
  const options = files.getByRole("option");
  const notes = files.getByTitle("docs/release notes.md");
  await prompt.click();
  await prompt.fill("Literal @");
  await files.getByText("Type to search for files").waitFor();
  await prompt.press("Space");
  await page.keyboard.type("release");
  assert.ok(await files.isHidden());
  assert.deepEqual(queries, []);

  await prompt.fill("Discuss ");
  await page.keyboard.type("@release");
  await notes.waitFor();
  assert.equal(await options.count(), 2);
  await prompt.press("Escape");
  await files.waitFor({ state: "hidden" });
  await page.keyboard.type(" notes in prose");
  assert.ok(await files.isHidden(), "Escape keeps subsequent prose out of the file picker");
  const prose = "Discuss @release notes in prose";
  assert.equal(await prompt.inputValue(), prose);

  await page.keyboard.type(" @release");
  await files.getByTitle("docs/release plan.md").waitFor();
  await prompt.press("Space");
  assert.ok(await files.isVisible(), "a space inside a typed filename keeps the search open");
  await page.keyboard.type("notes");
  await notes.waitFor();
  assert.equal(await options.count(), 1);
  assert.equal(queries.at(-1), "release notes");
  assert.equal(await notes.getAttribute("aria-selected"), "true");
  await prompt.press("Enter");
  await files.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), prose + " [release notes.md](/project/docs/release notes.md) ");

  await prompt.fill("See later");
  await prompt.evaluate(node => node.setSelectionRange(4, 4));
  await page.keyboard.type("@release");
  await notes.waitFor();
  await prompt.press("ArrowDown");
  assert.equal(await notes.getAttribute("aria-selected"), "true");
  await prompt.press("Tab");
  await files.waitFor({ state: "hidden" });
  assert.ok(await prompt.evaluate(node => document.activeElement === node));
  assert.equal(await prompt.getAttribute("aria-activedescendant"), null);
  await page.keyboard.type("this ");
  assert.equal(await prompt.inputValue(), "See [release notes.md](/project/docs/release notes.md) this later");

  async function tabAway(menu, key = "Tab") {
    const draft = await prompt.inputValue();
    await prompt.press(key);
    await menu.waitFor({ state: "hidden" });
    assert.equal(await prompt.inputValue(), draft);
    assert.ok(await prompt.evaluate(node => document.activeElement !== node));
  }
  await prompt.fill("@release notes");
  await notes.waitFor();
  await tabAway(files, "Shift+Tab");
  await prompt.fill("@missing");
  await files.getByText("No results", { exact: true }).waitFor();
  await tabAway(files);
  await prompt.fill("@release notes");
  await notes.evaluate(button => { button.disabled = true; });
  await tabAway(files);

  await prompt.fill("See (");
  await page.keyboard.type("@release notes");
  await notes.waitFor();
  await prompt.press("Escape");
  await files.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "See (@release notes");
  await prompt.fill("Discuss ");

  await page.keyboard.type("@release /model");
  const models = page.getByRole("listbox", { name: "Recent models" });
  await models.getByRole("option").first().waitFor();
  assert.ok(await files.isHidden());
  await tabAway(models);
  assert.deepEqual(effects, []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
