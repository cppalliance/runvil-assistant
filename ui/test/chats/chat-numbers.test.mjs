import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("hold Alt for chat numbers and jump in visible sidebar order without losing drafts", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const project = { id: "local", name: "Runvil", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  const state = join(profile, "state");
  await mkdir(state);
  const items = Array.from({ length: 11 }, (_, i) => ({
    text: "Topic " + i, model: "", pinned: i === 0, project: i <= 7 ? "local" : null,
  }));
  await writeFile(join(state, "drafts.json"), JSON.stringify(savedState({ items, selected: 8, projects: [project] })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.locator("#prompt");
  const sidebar = page.locator("#sidebar");
  const hints = sidebar.locator("kbd");
  const first = hints.first();
  const folder = sidebar.locator(".folder");
  const press = shortcut => page.keyboard.press(shortcut);
  const jump = async (slot, name) => {
    await press("Alt+" + slot);
    assert.equal(await editor.inputValue(), name);
    assert.equal(await sidebar.locator("[aria-current]").textContent(), name);
  };
  await sidebar.getByText("Topic 0", { exact: true }).waitFor();
  await editor.fill("Long unsent draft in another chat with space at the end ");
  await editor.click();
  await page.keyboard.down("Alt");
  assert.equal(await hints.count(), 0);
  await first.waitFor();
  assert.deepEqual(await hints.allTextContents(), Array.from({ length: 9 }, (_, i) => "Alt+" + (i + 1)));
  assert.deepEqual(await sidebar.locator(".chat:has(+ kbd)").allTextContents(), [
    "Topic 0", "Topic 7", "Topic 6", "Topic 5", "Topic 4", "Topic 3", "Topic 10", "Topic 9",
    "Long unsent draft in another chat with space at the end",
  ]);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../chat-numbers.png"), scale: "css" });
  }
  await press("2");
  await page.keyboard.up("Alt");
  assert.equal(await hints.count(), 0);
  assert.equal(await editor.inputValue(), "Topic 7");
  await press("Alt+9");
  assert.equal(await editor.inputValue(), "Long unsent draft in another chat with space at the end ");
  await folder.click();
  await editor.focus();
  await jump(2, "Topic 10");
  await jump(9, "Topic 10");
  await sidebar.locator("#pinned-heading").click();
  await jump(2, "Topic 9");
  await press("Control+k");
  await page.locator("#query").waitFor();
  await press("Alt+1");
  await press("Escape");
  assert.equal(await editor.inputValue(), "Topic 9");
  await sidebar.locator("[aria-current]").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).waitFor();
  await press("Alt+1");
  assert.equal(await editor.inputValue(), "Topic 9");
  await press("Escape");
  await folder.click();
  await sidebar.getByRole("button", { name: "Show more" }).click();
  await editor.click();
  await jump(7, "Topic 1");
  await chooseModel(page);
  fixture.requestCommands({ path: "/probe.txt" });
  await editor.press("Enter");
  const allow = page.getByRole("button", { name: "Allow once" });
  await allow.waitFor();
  await jump(1, "Topic 7");
  await page.setViewportSize({ width: 390, height: 680 });
  await sidebar.waitFor({ state: "hidden" });
  await press("Alt+7");
  await allow.waitFor();
  assert.ok(await sidebar.isHidden());
  assert.equal(await sidebar.locator(".waiting").getAttribute("aria-keyshortcuts"), "Control+Alt+A");
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done");
  await page.getByText("Hello done").waitFor();
  await desktop.close(true);
});
