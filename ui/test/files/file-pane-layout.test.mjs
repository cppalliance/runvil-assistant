import assert from "node:assert/strict";
import { test } from "node:test";
import { join, toNamespacedPath } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { session, savedState } from "../desktop.mjs";

test("Files remembers widths and preserves its snapshot across responsive modes", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.locator("#prompt").click();
  const snapshot = "Saved snapshot\n" + "line\n".repeat(100);
  const open = async () => {
    await page.locator("#source").setInputFiles({ name: "geometry.txt", mimeType: "text/plain", buffer: Buffer.from(snapshot) });
    await page.getByRole("button", { name: "Open file geometry.txt", exact: true }).click();
  };
  await open();
  const panel = page.locator("#file-viewer"), source = page.locator("#file-source"), handle = page.locator("#files-resize");
  const state = async (width, sidebarWidth, overlay) => {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    if (await page.locator("#sidebar").isVisible() !== !!sidebarWidth) await page.locator("#toggle").click();
    await page.evaluate(sidebarWidth => {
      if (sidebarWidth) document.getElementById("sidebar-resize").dispatchEvent(new KeyboardEvent("keydown", { key: sidebarWidth === 240 ? "Home" : "End", bubbles: true }));
    }, sidebarWidth);
    await page.waitForFunction(expected => {
      const panel = document.getElementById("file-viewer");
      return (panel.dataset.overlay !== undefined) === expected;
    }, overlay).catch(async error => {
      const actual = await page.evaluate(() => ({ width: document.documentElement.clientWidth,
        sidebar: document.getElementById("sidebar").getBoundingClientRect().width,
        hidden: document.getElementById("sidebar").hidden, overlay: document.getElementById("file-viewer").dataset.overlay }));
      throw new Error(JSON.stringify({ width, sidebarWidth, overlay, actual }), { cause: error });
    });
    assert.equal(await page.locator("main").evaluate(node => node.inert), overlay);
    assert.equal(await handle.isHidden(), overlay);
    if (overlay) {
      assert.ok(Math.abs((await panel.boundingBox()).width - width) < 2);
    } else {
      const main = await page.locator("main").boundingBox();
      assert.ok(main.width >= 319, "Docked main retains its reserve");
      assert.ok((await panel.boundingBox()).width >= 319, "Docked Files retains its minimum");
    }
    assert.equal(await source.textContent(), snapshot);
  };
  await handle.press("ArrowLeft");
  assert.equal(await page.evaluate(() => localStorage.getItem("assistant.files.width")), "608");
  await page.reload();
  await page.locator("#prompt").waitFor();
  await open();
  assert.ok(Math.abs((await panel.boundingBox()).width - 608) < 2);
  await source.evaluate(node => { node.scrollTop = 140; });
  await page.locator("#prompt").focus();
  await page.setViewportSize({ width: 719, height: 800 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  assert.equal(await panel.evaluate(node => node.contains(document.activeElement)), true, "Newly inert composer focus enters Files");
  for (const args of [[719, 0, true], [720, 0, false], [959, 240, true], [960, 240, false], [960, 520, true], [1159, 520, true], [1160, 520, false]]) {
    await state(...args);
  }
  await state(1400, 240, false);
  assert.equal(await source.evaluate(node => node.scrollTop), 140);
  await handle.press("Enter");
  assert.equal(await page.evaluate(() => localStorage.getItem("assistant.files.width")), "600");
  const full = page.locator("#files-full-view");
  await handle.focus();
  await page.setViewportSize({ width: 719, height: 800 });
  await handle.waitFor({ state: "hidden" });
  assert.equal(await source.evaluate(node => document.activeElement === node), true, "A hidden outer separator yields focus to Files on overlay entry");
  await state(1400, 240, false);
  await handle.focus();
  await handle.press("Control+Shift+f");
  assert.equal(await source.evaluate(node => document.activeElement === node), true, "A hidden outer separator yields focus to Files in full view");
  await full.click();
  await full.click(); assert.ok(await handle.isHidden());
  await state(390, 0, true);
  await full.click();
  await page.locator("#toggle").focus();
  await page.setViewportSize({ width: 391, height: 800 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator("#toggle").evaluate(node => document.activeElement === node), true, "Overlay resize preserves usable titlebar focus");
  await source.focus();
  for (const width of [1121, 390]) {
    await state(width, width > 960 ? 240 : 0, width < 720);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished)));
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `files-layout-${theme}-${width}.png`), scale: "css" });
    }
  }
  await desktop.close(true);
});

test("canceling a tree-divider drag on mode change repairs its newly inert composer origin", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, launch } = await session(t);
  const project = join(profile, "Project");
  await mkdir(project); await writeFile(join(project, "example.txt"), "Keep the file snapshot");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep this draft", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(project) }],
  })));
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1400, height: 800 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer"), inner = page.locator("#files-tree-resize");
  await prompt.click();
  await page.locator("#toggle-panel").click();
  await panel.getByRole("treeitem", { name: "example.txt", exact: true }).click();
  await inner.press("ArrowLeft");
  const preference = await page.evaluate(() => localStorage.getItem("assistant.files.tree-width"));
  const start = async () => {
    await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(2, 7));
    const box = await inner.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 100);
    await page.mouse.down(); await page.mouse.move(box.x - 40, box.y + 100, { steps: 3 });
    assert.equal(await inner.getAttribute("data-resizing"), "");
  };
  const canceled = async () => {
    await page.waitForFunction(() => !document.getElementById("files-tree-resize").hasAttribute("data-resizing"));
    await page.mouse.up();
    assert.equal(await panel.evaluate(node => node.contains(document.activeElement)
      && !document.activeElement.closest("[hidden], [inert]")), true);
    assert.equal(await page.evaluate(() => localStorage.getItem("assistant.files.tree-width")), preference);
    assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep this draft", 2, 7]);
    assert.equal(await page.locator("#file-source").textContent(), "Keep the file snapshot");
  };
  await start(); await page.keyboard.press("Control+Shift+f"); await canceled();
  await page.locator("#files-full-view").click();
  await start(); await page.setViewportSize({ width: 390, height: 800 }); await canceled();
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.waitForFunction(value => document.getElementById("files-tree-resize").getAttribute("aria-valuenow") === value, preference);
  await desktop.close(true);
});
