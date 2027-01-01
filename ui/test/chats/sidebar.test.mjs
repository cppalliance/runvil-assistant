import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("a collapsed section shows work and requests for approval in its chats", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "local", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [], selected: null, projects: [project],
  })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const sidebar = page.getByRole("navigation");
  const editor = page.getByRole("textbox", { name: "Message" });
  const recent = sidebar.getByRole("button", { name: "Recents", exact: true });
  const working = sidebar.getByRole("status", { name: "Working" });
  const waiting = sidebar.getByRole("status", { name: "Needs approval" });
  await editor.fill("Check the project");
  await chooseModel(page);
  await editor.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.ok(await working.isHidden());
  await recent.click();
  await working.waitFor();
  assert.equal(await sidebar.locator(".running:visible").count(), 0);
  assert.equal(await working.count(), 1);
  const ring = await working.boundingBox();
  const label = await recent.boundingBox();
  assert.ok(Math.abs(ring.y + ring.height / 2 - label.y - label.height / 2) < 1);
  const heading = await recent.locator("..").boundingBox();
  assert.ok(Math.abs(ring.x + ring.width - (heading.x + heading.width - 12)) < 2,
    "The activity indicator keeps its trailing inset when the scrollbar gutter changes");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await working.evaluate(node => getComputedStyle(node).animationName), "none");
  await page.emulateMedia({ reducedMotion: null });
  await editor.hover();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../collapsed.png"), scale: "css" });
  }

  await recent.press("Enter");
  assert.ok(await working.isHidden());
  const row = sidebar.getByText("Check the project", { exact: true });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await sidebar.getByRole("button", { name: "Pinned", exact: true }).click();
  await sidebar.locator("#pinned-group").getByRole("status", { name: "Working" }).waitFor();
  await recent.click();
  assert.equal(await working.count(), 1);
  fixture.finish(" finished");
  await page.getByText("Hello finished", { exact: true }).waitFor();
  await working.waitFor({ state: "hidden" });

  const folder = sidebar.getByRole("group", { name: "Runvil", exact: true });
  await folder.getByRole("button", { name: "Start new chat in Runvil" }).click();
  await editor.fill("Approve a command");
  await chooseModel(page);
  fixture.requestCommands({ path: "/probe.txt" });
  await editor.press("Enter");
  await page.getByRole("button", { name: "Allow once" }).waitFor();
  await editor.fill("Keep this follow-up draft");
  for (const width of [767, 768, 769]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(width => {
      const sidebar = document.getElementById("sidebar");
      return sidebar.hidden === (width < 768) && sidebar.inert === (width < 768);
    }, width);
    assert.equal(await editor.inputValue(), "Keep this follow-up draft");
    assert.equal(await page.getByRole("button", { name: "Allow once" }).count(), 1);
  }
  await page.setViewportSize({ width: 767, height: 800 });
  await sidebar.waitFor({ state: "hidden" });
  await page.locator("#toggle").click();
  await page.waitForFunction(() => !document.getElementById("sidebar").inert);
  await page.locator("#recents").focus();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.getElementById("sidebar").inert
    && document.activeElement === document.getElementById("prompt"));
  await page.keyboard.press("Alt+1");
  assert.equal(await editor.inputValue(), "Keep this follow-up draft");
  assert.equal(await page.getByRole("button", { name: "Allow once" }).count(), 1);
  await page.keyboard.press("Control+Alt+a");
  assert.equal(await page.getByRole("button", { name: "Allow once" }).count(), 1);
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.waitForFunction(() => !document.getElementById("sidebar").inert);
  await folder.getByRole("button", { name: "Collapse folder Runvil" }).click();
  await editor.click();
  await waiting.waitFor();
  assert.equal(await waiting.textContent(), "Needs approval");
  assert.match(await waiting.getAttribute("title"), /Ctrl\+Alt\+A/);
  assert.ok(await working.isHidden());
  await page.keyboard.press("Control+Alt+a");
  assert.equal(await folder.getByRole("button", { name: "Collapse folder Runvil" }).count(), 1);
  await folder.getByText("Approve a command", { exact: true }).waitFor();
  assert.ok(await waiting.isHidden());
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await folder.getByRole("button", { name: "Collapse folder Runvil" }).click();
  await editor.click();
  await working.waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await sidebar.locator(".section-activity").count(), 0);
  assert.equal(await sidebar.locator(".unread").count(), 0);
  assert.equal(await sidebar.getByRole("status", { name: "Unread" }).count(), 0);
  await desktop.close(true);
});
