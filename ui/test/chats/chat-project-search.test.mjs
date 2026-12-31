import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("identify and filter same-title chats by project while preserving the query, draft and attachment", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const projects = [];
  for (const name of ["Alpha", "Beta"]) {
    const path = join(profile, name); await mkdir(path);
    projects.push({ id: name.toLowerCase(), name, path: toNamespacedPath(path) });
  }
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [
      { title: "Review", text: "Alpha draft", project: "alpha", model: "" },
      { title: "Review", text: "Beta draft", project: "beta", model: "" },
      { title: "Review", text: "Loose draft", project: null, model: "" },
      { title: "Unrelated", text: "Another Alpha draft", project: "alpha", model: "" },
    ], selected: 0, projects,
  })));
  const desktop = await launch(), { page } = desktop;
  const editor = page.locator("#prompt"), dialog = page.getByRole("dialog", { name: "Search chats", exact: true });
  const query = dialog.getByRole("combobox", { name: "Search chats", exact: true });
  const filter = dialog.getByRole("combobox", { name: "Project", exact: true });
  const rows = dialog.locator("#results").getByRole("option");
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Alpha draft");
  await page.locator("#source").setInputFiles({ name: "keep.txt", mimeType: "text/plain", buffer: Buffer.from("Keep attached contents") });
  await page.locator("#selected").getByText("keep.txt", { exact: true }).waitFor();
  await editor.click();
  await editor.evaluate(node => node.setSelectionRange(1, 6, "backward"));
  await editor.press("Control+k"); await dialog.waitFor();
  assert.equal(await rows.count(), 4);
  await query.fill("Review"); assert.equal(await rows.count(), 3);
  assert.deepEqual((await rows.locator("small").allTextContents()).sort(), ["Alpha", "Beta", "No project"]);
  await filter.selectOption({ label: "Beta" });
  assert.equal(await query.inputValue(), "Review"); assert.equal(await rows.count(), 1);
  assert.equal(await rows.locator("small").textContent(), "Beta");
  assert.equal(fixture.exchanges.length, 0);
  await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    ["Alpha draft", 1, 6, "backward"]);
  assert.ok(await page.locator("#selected").getByText("keep.txt", { exact: true }).isVisible());
  await editor.press("Control+k"); await dialog.waitFor();
  assert.equal(await filter.inputValue(), ""); assert.equal(await query.inputValue(), "");
  await query.fill("Review"); await filter.selectOption({ label: "No project" });
  assert.equal(await rows.count(), 1); assert.equal(await rows.locator("small").textContent(), "No project");
  await query.fill("missing"); await dialog.getByText("No matches", { exact: true }).waitFor();
  await filter.selectOption({ label: "Alpha" }); assert.equal(await query.inputValue(), "missing");
  await query.fill("Review"); await filter.selectOption({ label: "All projects" });
  await page.setViewportSize({ width: 390, height: 700 });
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../chat-project-search.png"), scale: "css" });
  }
  await filter.selectOption({ label: "Beta" }); await query.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Beta draft");
  assert.ok(await page.locator("#selected").isHidden()); assert.equal(fixture.exchanges.length, 0);
  await editor.press("Control+k"); await filter.selectOption({ label: "Alpha" }); await query.fill("Review");
  await query.press("Enter"); await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Alpha draft");
  assert.equal(await editor.inputValue(), "Alpha draft");
  assert.ok(await page.locator("#selected").getByText("keep.txt", { exact: true }).isVisible());
  assert.equal(fixture.exchanges.length, 0); await desktop.close(true);
});
