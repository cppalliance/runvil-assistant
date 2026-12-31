import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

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
