import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("sidebar separator supports keyboard reset, cancelled drag, and viewport restoration", {
  skip: process.platform !== "win32", timeout: 30000,
}, async t => {
  const { launch, profile } = await session(t);
  const project = join(profile, "Project");
  await mkdir(project);
  await writeFile(join(project, "example.txt"), "Resize preserves this project");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep this draft", project: "demo", model: "openrouter/vendor/fixture" }], selected: 0,
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(project) }],
  })));
  const { page } = await launch();
  await page.waitForFunction(() => document.getElementById("prompt").value === "Keep this draft"
    && document.getElementById("startup").hidden);
  await page.setViewportSize({ width: 1100, height: 800 });
  // Hidden WebView2 needs pointer activation before native keyboard delivery.
  await page.locator("#prompt").click();
  const handle = page.getByRole("separator", { name: "Sidebar width" });
  const width = async () => Number(await handle.getAttribute("aria-valuenow"));
  await handle.focus();
  await page.keyboard.press("Enter"); assert.equal(await width(), 260);
  await page.keyboard.press("ArrowRight");
  assert.equal(await width(), 270);
  await page.keyboard.press("ArrowLeft"); assert.equal(await width(), 260);
  await page.keyboard.press("Home"); assert.equal(await width(), 240);
  await page.keyboard.press("End"); assert.equal(await width(), 520);
  await page.setViewportSize({ width: 720, height: 800 });
  await page.waitForFunction(() => document.getElementById("sidebar-resize").getAttribute("aria-valuenow") === "400");
  const bounds = await handle.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 90, bounds.y + 100);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await width(), 400);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.waitForFunction(() => document.getElementById("sidebar-resize").getAttribute("aria-valuenow") === "520");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.waitForFunction(() => document.getElementById("file-viewer").dataset.overlay !== undefined);
  const overlay = await page.locator("#file-viewer").boundingBox();
  assert.ok(Math.abs(overlay.x) <= 1 && Math.abs(overlay.width - 1100) <= 1,
    "The wide sidebar leaves too little room for two panes, so Files fills the viewport");
  assert.equal(await page.locator("main").evaluate(node => node.inert), true);
  assert.equal(await page.locator("#sidebar").evaluate(node => node.inert), true);
  await page.setViewportSize({ width: 1160, height: 800 });
  await page.waitForFunction(() => {
    const sidebar = document.getElementById("sidebar").getBoundingClientRect();
    const files = document.getElementById("file-viewer").getBoundingClientRect();
    return files.width > 0 && files.left - sidebar.right >= 319;
  });
  assert.equal(await page.locator("main").evaluate(node => node.inert), false);
  assert.equal(await page.locator("#sidebar").evaluate(node => node.inert), false);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep this draft");
  await page.keyboard.press("Control+Alt+b");
  await page.locator("#file-viewer").waitFor({ state: "hidden" });
  await handle.dblclick(); assert.equal(await width(), 260);
  await handle.focus();
  await page.keyboard.press("Control+b");
  await handle.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement === document.getElementById("toggle"));
  assert.equal(await page.locator("#toggle").evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Control+b");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const [size, viewport] of [["normal", 1100], ["narrow", 390]]) {
      await page.setViewportSize({ width: viewport, height: 800 });
      if (viewport === 390) {
        await page.locator("#sidebar").waitFor({ state: "hidden" });
        await page.locator("#toggle").click();
        await page.locator("#sidebar").waitFor({ state: "visible" });
        assert.equal(await page.locator("#sidebar").evaluate(node => {
          const surface = document.createElement("div");
          surface.style.backgroundColor = "var(--surface)";
          node.append(surface);
          const expected = getComputedStyle(surface).backgroundColor;
          surface.remove();
          const background = getComputedStyle(node).backgroundColor;
          return background === expected && !background.startsWith("rgba(") && background !== "transparent";
        }), true, "Floating sidebar uses the opaque theme surface so conversation text cannot bleed through");
      } else {
        await handle.waitFor({ state: "visible" });
        await handle.press("ArrowRight");
        await handle.press("ArrowLeft");
      }
      if (process.env.ASSISTANT_SCREENSHOT) {
        const protocol = await page.context().newCDPSession(page);
        const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        await writeFile(join(process.env.ASSISTANT_SCREENSHOT, `sidebar-resize-${theme}-${size}.png`), Buffer.from(data, "base64"));
        await protocol.detach();
      }
    }
  }
});
