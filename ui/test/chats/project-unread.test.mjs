import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("clear a project's existing unread replies without losing a new reply or another folder's marks", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const projects = ["Runvil", "Docs"].map(name => ({
    id: name, name, path: toNamespacedPath(join(profile, name)),
  }));
  for (const project of projects) await mkdir(project.path);
  const state = join(profile, "state");
  await mkdir(state);
  const items = Array.from({ length: 8 }, (_, i) => ({
    project: "Runvil", model: "", text: "Draft " + i, pinned: i === 1,
  }));
  items.push({ project: "Docs", model: "", text: "Outside" });
  await writeFile(join(state, "drafts.json"), JSON.stringify(savedState({
    projects, items, selected: 0, appearance: { pinnedProjects: ["Runvil"] },
  })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const folder = page.locator("#pinned-projects .project");
  const trigger = folder.locator(".folder");
  const editor = page.locator("#prompt");
  const sidebar = page.getByRole("navigation");
  const row = name => sidebar.locator(".chat").filter({ hasText: name });
  const description = (name, expected) => page.waitForFunction(({ name, expected }) => [...document.querySelectorAll("nav .chat")]
    .find(node => node.textContent === name)?.getAttribute("aria-description") === expected, { name, expected });
  const clear = page.getByRole("menuitem", { name: "Mark all as read" });
  const openMenu = async () => {
    await trigger.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Unpin project" }).waitFor();
  };
  await openMenu();
  assert.ok(await clear.isHidden());
  await page.keyboard.press("Escape");
  const run = async text => {
    await row(text).click();
    await chooseModel(page);
    await editor.press("Enter");
    await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  };
  for (const text of ["Draft 0", "Draft 1", "Outside"]) {
    await run(text);
    fixture.finish(" in " + text);
    await page.locator(".answer").getByText("Hello in " + text).waitFor();
    await page.locator("article").last().locator(".answer-actions").waitFor();
    await description(text, null);
    await page.keyboard.press("Control+Shift+u");
    await description(text, "Marked unread");
  }
  await folder.getByRole("button", { name: "Show less" }).click();
  assert.ok(await row("Draft 0").isHidden());
  await run("Draft 7");
  await page.keyboard.press("Control+n");
  await editor.fill("Keep my draft");
  await trigger.click();
  await openMenu();
  await clear.waitFor();
  assert.equal(await sidebar.locator(".unread").count(), 3);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-unread.png"), scale: "css" });
  }
  fixture.finish(" after the menu opened");
  await page.waitForFunction(() => document.querySelectorAll("nav .unread").length === 4);
  await clear.click();
  await description("Draft 0", null);
  await description("Draft 1", null);
  assert.equal(await row("Draft 7").getAttribute("aria-description"), "Unread");
  assert.equal(await row("Outside").getAttribute("aria-description"), "Marked unread");
  await folder.getByRole("status", { name: "Unread" }).waitFor();
  await openMenu();
  await page.keyboard.press("ArrowDown");
  assert.ok(await clear.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Enter");
  await description("Draft 7", null);
  assert.ok(await folder.getByRole("status", { name: "Unread" }).isHidden());
  assert.equal(await trigger.getAttribute("aria-expanded"), "false");
  await openMenu();
  assert.ok(await clear.isHidden());
  assert.equal(await editor.inputValue(), "Keep my draft");
  assert.equal(await row("Outside").getAttribute("aria-description"), "Marked unread");
  await page.keyboard.press("Escape");
  await desktop.close(true);
});
