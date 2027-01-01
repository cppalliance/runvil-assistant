import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("sidebar separator supports keyboard reset, cancelled drag, and viewport restoration", {
  skip: process.platform !== "win32", timeout: 60000,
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
  for (const viewport of [769, 768]) {
    await page.setViewportSize({ width: viewport, height: 800 });
    await page.waitForFunction(expected => {
      const sidebar = document.getElementById("sidebar");
      const handle = document.getElementById("sidebar-resize");
      return !sidebar.hidden && !sidebar.inert && !handle.hidden
        && Number(handle.getAttribute("aria-valuenow")) === expected;
    }, viewport - 320);
    const layout = await page.evaluate(() => ({
      sidebar: document.getElementById("sidebar").getBoundingClientRect().right,
      main: document.querySelector("main").getBoundingClientRect().left,
    }));
    assert.ok(Math.abs(layout.sidebar - layout.main) <= 1, "The sidebar docks from 768 CSS pixels");
  }
  const bounds = await handle.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 90, bounds.y + 100);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await width(), 448);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 90, bounds.y + 100);
  await page.setViewportSize({ width: 767, height: 800 });
  await page.waitForFunction(() => {
    const sidebar = document.getElementById("sidebar");
    const handle = document.getElementById("sidebar-resize");
    return sidebar.hidden && sidebar.inert && handle.hidden && handle.inert
      && handle.dataset.resizing === undefined;
  });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => localStorage.getItem("assistant.sidebar-width")), "520");
  assert.equal(await page.locator("main").evaluate(node => node.getBoundingClientRect().left), 0);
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
  await page.keyboard.press("Control+b");
  await page.waitForFunction(() => document.getElementById("sidebar").hidden && document.getElementById("sidebar").inert);
  await page.keyboard.press("Control+Alt+b");
  await page.locator("#file-viewer").waitFor({ state: "visible" });
  await page.keyboard.press("Control+Alt+b");
  await page.locator("#file-viewer").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#sidebar").evaluate(node => node.inert), true,
    "Closing Files cannot re-enable the collapsed sidebar");
  assert.equal(await page.evaluate(() => !!document.activeElement.closest("[hidden], [inert]")), false);
  await page.keyboard.press("Control+b");
  await page.waitForFunction(() => !document.getElementById("sidebar").inert);
  await handle.dblclick(); assert.equal(await width(), 260);
  await handle.focus();
  await page.keyboard.press("Control+b");
  await handle.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement === document.getElementById("toggle"));
  assert.equal(await page.locator("#toggle").evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Control+b");
  for (const id of ["create", "search"]) {
    await page.waitForFunction(() => !document.getElementById("sidebar").inert);
    await page.locator("#" + id).focus();
    await page.keyboard.press("Control+b");
    await page.waitForFunction(id => document.activeElement === document.getElementById(id)
      && document.activeElement.closest("#shortcuts"), id);
    await page.keyboard.press("Control+b");
    await page.waitForFunction(() => !document.getElementById("sidebar").inert
      && document.activeElement === document.getElementById("toggle"));
  }
  await page.locator("#recents").focus();
  await page.keyboard.press("Control+b");
  await page.waitForFunction(() => document.activeElement === document.getElementById("toggle"));
  for (let index = 0; index < 8; index++) {
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.getElementById("sidebar").contains(document.activeElement)), false);
  }
  await page.locator("#prompt").focus();
  await page.keyboard.press("Control+b");
  await page.waitForFunction(() => !document.getElementById("sidebar").inert);
  assert.equal(await page.locator("#prompt").evaluate(node => document.activeElement === node), true,
    "Opening the sidebar leaves an active draft editor focused");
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

test("startup isolation survives layout changes and releases to the collapsed sidebar policy", {
  skip: process.platform !== "win32", timeout: 30000,
}, async t => {
  const { launch } = await session(t);
  const { page } = await launch();
  let client, hold = true;
  const frames = [];
  let received;
  const history = new Promise(resolve => { received = resolve; });
  await page.routeWebSocket("**/socket", connection => {
    client = connection;
    const server = connection.connectToServer();
    connection.onMessage(frame => server.send(frame));
    server.onMessage(frame => {
      if (hold) frames.push(frame);
      else connection.send(frame);
      if (JSON.parse(frame).kind === "historyComplete") received();
    });
  });
  await page.reload();
  await history;
  await page.locator("#startup").waitFor();
  for (const width of [768, 767]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(width => document.documentElement.clientWidth === width
      && document.getElementById("sidebar").hidden === (width < 768), width);
    assert.equal(await page.locator("main").evaluate(node => node.inert), true);
    assert.equal(await page.locator("#sidebar").evaluate(node => node.inert), true);
  }
  hold = false;
  for (const frame of frames) client.send(frame);
  await page.waitForFunction(() => !document.body.hasAttribute("data-starting")
    && !document.querySelector("main").inert && document.getElementById("sidebar").inert);
  assert.equal(await page.locator("#sidebar").evaluate(node => node.hidden), true);
  await page.locator("#prompt").fill("Ready after startup");
  await page.locator("#toggle").click();
  await page.waitForFunction(() => !document.getElementById("sidebar").inert);
  await page.locator("#recents").focus();
  assert.equal(await page.locator("#recents").evaluate(node => node === document.activeElement), true);
  assert.equal(await page.locator("#prompt").inputValue(), "Ready after startup");
});

test("native window zoom crosses the sidebar boundary without changing the draft or preferred width", {
  skip: process.platform !== "win32", timeout: 30000,
}, async t => {
  const { launch } = await session(t);
  const { page } = await launch();
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep this zoom draft");
  await prompt.click();
  await page.keyboard.press("Alt+v");
  await page.getByRole("menu", { name: "View", exact: true }).getByText("Window zoom: 100%", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  const baseline = await page.evaluate(() => ({ ratio: devicePixelRatio, width: document.documentElement.clientWidth }));
  assert.ok(baseline.width >= 768 && baseline.width < 1536);
  const handle = page.getByRole("separator", { name: "Sidebar width" });
  await handle.focus();
  await page.keyboard.press("End");
  const preferred = await page.evaluate(() => localStorage.getItem("assistant.sidebar-width"));
  await prompt.focus();
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await page.waitForFunction(({ ratio, percent }) => Math.abs(devicePixelRatio / ratio - percent / 100) < 0.015,
      { ratio: baseline.ratio, percent });
    if (await page.evaluate(() => document.documentElement.clientWidth < 768)) break;
  }
  await page.waitForFunction(() => document.getElementById("sidebar").hidden && document.getElementById("sidebar").inert
    && document.getElementById("sidebar-resize").hidden);
  assert.equal(await prompt.inputValue(), "Keep this zoom draft");
  assert.equal(await prompt.evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("Control+0");
  await page.waitForFunction(width => document.documentElement.clientWidth === width
    && !document.getElementById("sidebar").hidden && !document.getElementById("sidebar").inert, baseline.width);
  assert.equal(await page.evaluate(() => localStorage.getItem("assistant.sidebar-width")), preferred);
  assert.equal(await handle.getAttribute("aria-valuenow"), preferred);
  assert.equal(await prompt.inputValue(), "Keep this zoom draft");
});
