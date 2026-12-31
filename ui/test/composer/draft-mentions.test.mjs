import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("open a draft mention inline without sharing the file or replacing the editor", {
  skip: process.platform !== "win32", timeout: 40000,
}, async t => {
  const { profile, launch, fixture } = await session(t);
  const root = join(profile, "Runvil");
  const name = "release notes (v2).txt";
  const path = "/project/docs/" + name;
  const prefix = "🌿 Review our upcoming changes in ";
  const draft = prefix + "[" + name + "](/project/docs/release notes (v2\\).txt) ";
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "docs", name), "Local preview only");
  await writeFile(join(root, "other.txt"), "Opened from Files");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }], selected: 0,
    items: [{ text: "Draft", project: "demo", model: "openrouter/vendor/fixture" }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const effects = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const { kind, path } = JSON.parse(frame);
      if (["previewFile", "listFolder", "ask"].includes(kind)) effects.push([kind, path]);
      server.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Draft");
  const prompt = page.locator("#prompt");
  const link = page.locator(".composer").getByRole("link", { name: path, exact: true });
  const panel = page.locator("#file-viewer");
  const focused = el => el.evaluate(node => node === document.activeElement);
  await prompt.fill(prefix + "@release notes");
  await page.getByRole("option", { name: /release notes/ }).waitFor();
  await prompt.press("Tab");
  assert.equal(await prompt.inputValue(), draft);
  assert.deepEqual(effects, []);
  if (!await prompt.evaluate(node => typeof node.createValueRange === "function")) {
    assert.equal(await link.count(), 0);
    t.diagnostic("This WebView has plain-text mentions only.");
    await desktop.close(true);
    return;
  }
  assert.equal(await link.count(), 1);
  // Typing and undo still operate on the underlying text. Capture copy locally.
  // One input event is a single undo step across WebView versions.
  await page.keyboard.insertText("more");
  await prompt.press("Control+z");
  assert.equal(await prompt.inputValue(), draft);
  await prompt.evaluate(node => node.addEventListener("copy", event => {
    event.preventDefault();
    window.copied = node.value.slice(node.selectionStart, node.selectionEnd);
  }, { once: true }));
  await prompt.press("Control+a");
  await prompt.press("Control+c");
  assert.equal(await page.evaluate(() => window.copied), draft);
  await prompt.press("Control+End");
  const point = await prompt.evaluate(node => {
    const range = CSS.highlights.get("draft-mentions").values().next().value;
    const rect = [...range.getClientRects()].at(-1);
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      label: node.value.slice(range.startOffset, range.endOffset) };
  });
  assert.equal(point.label, "[" + name + "]");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../draft-mention.png"), scale: "css" });
  }
  await page.mouse.click(point.x, point.y);
  await panel.getByText("Local preview only", { exact: true }).waitFor();
  assert.ok(await page.locator("main").evaluate(node => node.inert));
  await page.keyboard.press("Escape");
  assert.ok(await focused(link));
  assert.ok(await page.evaluate(() => CSS.highlights.has("draft-focus")));
  await page.keyboard.press("Tab");
  assert.ok(await focused(prompt));
  assert.equal(await prompt.evaluate(node => node.selectionStart), draft.length);

  await page.setViewportSize({ width: 1121, height: 758 });
  await prompt.press("Shift+Tab");
  assert.ok(await focused(link));
  await page.keyboard.press("Enter");
  await panel.getByText("Local preview only", { exact: true }).waitFor();
  await prompt.focus();
  await prompt.press("Control+End");
  await page.keyboard.type("please");
  assert.equal(await prompt.inputValue(), draft + "please");
  assert.ok(await panel.isVisible());
  // Earlier draft references may change without closing or rereading this file.
  const earlier = "[first.txt](/project/first.txt) ";
  await prompt.press("Control+Home");
  await page.keyboard.insertText(earlier);
  assert.equal(await panel.getByRole("tab", { name, exact: true }).getAttribute("aria-selected"), "true");
  assert.ok(await panel.isVisible());
  await prompt.press("Control+z");
  assert.equal(await prompt.inputValue(), draft + "please");
  assert.equal(await panel.getByRole("tab", { name, exact: true }).getAttribute("aria-selected"), "true");
  assert.ok(await panel.isVisible());
  await prompt.fill("[other.txt](" + path + ") [x](/project/../x)");
  assert.ok(await panel.isVisible());
  assert.equal(await panel.getByRole("tab", { name, exact: true }).getAttribute("aria-selected"), "true");
  assert.equal(await page.locator(".composer").getByRole("link").count(), 0);
  await panel.getByRole("button", { name: "Close tab", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  assert.deepEqual(effects, [["listFolder", "/project"], ["previewFile", path], ["listFolder", "/project"], ["previewFile", path]]);

  // Project tabs remain independent of later draft edits and tree selection.
  effects.length = 0;
  await prompt.fill(draft);
  await link.press("Enter");
  await panel.getByText("Local preview only", { exact: true }).waitFor();
  await panel.getByRole("textbox", { name: "Filter files" }).focus();
  await panel.getByRole("treeitem", { name: "other.txt", exact: true }).click();
  const other = panel.getByText("Opened from Files", { exact: true });
  await other.waitFor();
  assert.equal(await link.getAttribute("aria-expanded"), "false");
  await prompt.fill("Keep this draft");
  assert.equal(await link.count(), 0);
  assert.ok(await other.isVisible());
  await other.press("Escape");
  assert.equal(await panel.getByRole("tab", { name: "other.txt", exact: true }).count(), 0);
  await panel.getByText("Local preview only", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "Close tab", exact: true }).click();
  await panel.waitFor({ state: "hidden" });

  await prompt.fill(draft);
  await prompt.press("Control+n");
  await prompt.fill(draft);
  assert.equal(await link.count(), 0);
  assert.deepEqual(effects, [["listFolder", "/project"], ["previewFile", path], ["previewFile", "/project/other.txt"], ["previewFile", path]]);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
