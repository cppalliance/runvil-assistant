import assert from "node:assert/strict";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));

async function seed(profile) {
  const root = join(profile, "Project");
  await mkdir(root);
  for (const name of ["alpha", "beta", "gamma"]) await writeFile(join(root, name + ".txt"), name + " original");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep this draft", project: "demo", model: "openrouter/vendor/fixture" }], selected: 0,
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(root) }],
  })));
  return root;
}

async function observe(page, commands, approvals = []) {
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "turn" && event.event.kind === "permission") approvals.push(event);
      client.send(frame);
    });
  });
  await page.reload();
}

async function capture(page, name) {
  if (!process.env.ASSISTANT_SCREENSHOT) return;
  await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), scale: "css" });
  if (name === "tabs-native-200-percent") {
    const protocol = await page.context().newCDPSession(page);
    try {
      const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + "-native.png"), Buffer.from(data, "base64"));
    } finally { await protocol.detach(); }
  }
}

test("Attachment tabs keep snapshot identity through chip replacement and release on chat changes and restart", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = await seed(profile);
  let desktop = await launch(), page = desktop.page;
  const commands = [];
  await observe(page, commands);
  await page.setViewportSize({ width: 1500, height: 900 });
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  const tabs = panel.getByRole("tablist", { name: "Open files" });
  const file = text => ({ name: "alpha.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  const open = page.locator("#selected").getByRole("button", { name: "Open file alpha.txt", exact: true });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await panel.getByRole("treeitem", { name: "alpha.txt", exact: true }).click();
  await source.getByText("alpha original", { exact: true }).waitFor();
  await page.locator("#source").setInputFiles(file("Original attachment snapshot"));
  const reads = commands.filter(command => command.kind === "previewFile").length;
  await open.click();
  await source.getByText("Original attachment snapshot", { exact: true }).waitFor();
  assert.equal(await tabs.getByRole("tab", { name: "alpha.txt", exact: true }).count(), 2);
  assert.equal(commands.filter(command => command.kind === "previewFile").length, reads, "Attachment tabs never resolve a project path by filename");
  await page.locator("#source").setInputFiles({ name: "extra.txt", mimeType: "text/plain", buffer: Buffer.from("Extra attachment") });
  await page.locator("#selected").getByText("extra.txt", { exact: true }).waitFor();
  assert.equal(await open.getAttribute("aria-expanded"), "true", "A rebuilt chip still reports its visible snapshot tab");
  await page.keyboard.press("Control+Alt+b");
  await panel.waitFor({ state: "hidden" });
  await page.locator("#selected .file").filter({ hasText: "extra.txt" }).getByRole("button", { name: "Remove attachment", exact: true }).click();
  assert.equal(await open.getAttribute("aria-expanded"), "false", "Rebuilding chips cannot expand a collapsed preview");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await source.getByText("Original attachment snapshot", { exact: true }).waitFor();
  await page.locator("#selected").getByRole("button", { name: "Remove attachment", exact: true }).click();
  await source.getByText("alpha original", { exact: true }).waitFor();
  assert.equal(await tabs.getByRole("tab").count(), 1);
  await page.locator("#source").setInputFiles(file("Replacement attachment snapshot"));
  await open.click();
  await source.getByText("Replacement attachment snapshot", { exact: true }).waitFor();
  assert.equal(await tabs.getByRole("tab").count(), 2);
  await page.keyboard.press("Control+Alt+b");
  await panel.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+Alt+b");
  await source.getByText("Replacement attachment snapshot", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "Enter full view", exact: true }).click();
  await page.locator("nav .chat").filter({ hasText: "Keep this draft" }).click();
  await panel.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await panel.getByRole("button", { name: "Exit full view", exact: true }).waitFor();
  assert.equal(await tabs.getByRole("tab").count(), 2);
  await tabs.getByRole("button", { name: "Close alpha.txt", exact: true }).nth(1).click();
  await panel.getByRole("treeitem", { name: "beta.txt", exact: true }).click();
  await source.getByText("beta original", { exact: true }).waitFor();
  await tabs.getByRole("button", { name: "Close beta.txt", exact: true }).click();
  await writeFile(join(root, "beta.txt"), "beta changed after closing");
  await page.keyboard.press("Control+Shift+t");
  await source.getByText("beta changed after closing", { exact: true }).waitFor();
  assert.equal(await tabs.getByRole("tab", { name: "beta.txt", exact: true }).getAttribute("aria-selected"), "true");
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  await page.locator("nav .chat").filter({ hasText: "Keep this draft" }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  assert.equal(await tabs.getByRole("tab").count(), 0);
  await open.click();
  await source.getByText("Replacement attachment snapshot", { exact: true }).waitFor();
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
  desktop = await launch(); page = desktop.page;
  await page.getByRole("button", { name: "Files", exact: true }).click();
  assert.equal(await page.locator("#file-tabs").getByRole("tab").count(), 0);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep this draft");
  await desktop.close(true);
});

async function panes(page) {
  const preview = await page.locator("#file-preview-pane").boundingBox();
  const tree = await page.locator("#project-files").boundingBox();
  assert.ok(preview && tree && preview.width > 0 && tree.width > 0);
  assert.ok(preview.x + preview.width <= tree.x + 1);
  assert.ok(tree.x + tree.width <= await page.evaluate(() => innerWidth) + 1);
  const inner = page.getByRole("separator", { name: "Resize file tree", exact: true });
  const values = await inner.evaluate(node => ["aria-valuemin", "aria-valuenow", "aria-valuemax"].map(name => Number(node.getAttribute(name))));
  assert.ok(values[0] > 0 && values[1] >= values[0] - 1 && values[1] <= values[2] + 1);
}

test("Native window zoom changes actual scale while tabs, image zoom and pending approval stay independent", options, async t => {
  const { profile, fixture, launch } = await session(t);
  await seed(profile);
  let desktop = await launch(), page = desktop.page;
  const commands = [], approvals = [];
  await observe(page, commands, approvals);
  const menu = async name => {
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByText("Window zoom: 100%", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  // Do not use setViewportSize until native scale is verified: CDP emulation
  // can conceal the CSS viewport change caused by WebView2 zoom.
  const baseline = await page.evaluate(() => ({ ratio: devicePixelRatio, width: innerWidth, height: innerHeight, outerWidth, outerHeight }));
  const scale = async factor => {
    await page.waitForFunction(({ ratio, factor }) => Math.abs(devicePixelRatio / ratio - factor) < 0.015, { ratio: baseline.ratio, factor });
    const actual = await page.evaluate(() => ({ ratio: devicePixelRatio, width: innerWidth, height: innerHeight, outerWidth, outerHeight }));
    assert.ok(Math.abs(actual.width - baseline.width / factor) <= 2, "Native zoom changes the CSS viewport at a fixed window size");
    assert.equal(actual.outerWidth, baseline.outerWidth);
    assert.equal(actual.outerHeight, baseline.outerHeight);
    if (factor === 2) t.diagnostic("Native zoom baseline and 200% metrics: " + JSON.stringify({ baseline, actual }));
  };
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer");
  await prompt.click();
  await page.keyboard.press("Control+Shift+=");
  await scale(1.1);
  await page.keyboard.press("Control+-");
  await scale(1);
  await page.keyboard.press("Control+=");
  await scale(1.1);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByText("Window zoom: 110%", { exact: true }).waitFor();
  await page.getByRole("menuitem", { name: "Reset zoom", exact: true }).click();
  await scale(1);
  await page.keyboard.press("Control+=");
  await scale(1.1);
  await page.reload();
  await scale(1);
  await menu("Zoom out");
  await scale(0.9);
  await page.keyboard.press("Control+0");
  await scale(1);

  const screenshot = await page.screenshot({ scale: "css" });
  await page.locator("#source").setInputFiles({ name: "screen.png", mimeType: "image/png", buffer: screenshot });
  await page.getByRole("button", { name: "screen.png", exact: true }).click();
  const gallery = page.getByRole("dialog", { name: "Image preview", exact: true });
  const image = gallery.getByRole("img");
  await image.evaluate(node => node.decode());
  const imageWidth = (await image.boundingBox()).width;
  await page.keyboard.press("Control+=");
  await page.waitForFunction(width => document.querySelector("#image-preview img").getBoundingClientRect().width > width + 1, imageWidth);
  assert.equal(await page.evaluate(() => devicePixelRatio), baseline.ratio, "Image zoom does not zoom the whole window");
  await page.keyboard.press("Escape");
  fixture.requestCommands({ path: "/project/alpha.txt" });
  await prompt.fill("Review alpha");
  await page.locator("#send").click();
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  const identity = structuredClone(approvals.at(-1));
  const before = consequential(commands).length, exchanges = fixture.exchanges.length;
  await prompt.fill("Keep this later draft");
  await page.getByRole("button", { name: "Files", exact: true }).click();
  for (const name of ["alpha", "beta"]) {
    await panel.getByRole("treeitem", { name: name + ".txt", exact: true }).click();
    await panel.locator("#file-source").getByText(name + " original", { exact: true }).waitFor();
  }
  await panel.getByRole("button", { name: "Enter full view", exact: true }).click();
  await page.keyboard.press("Control+=");
  await scale(1.1);
  await panes(page);
  assert.equal(await panel.getByRole("tab", { name: "beta.txt", exact: true }).getAttribute("aria-selected"), "true");
  assert.ok(await panel.getByRole("button", { name: "Exit full view", exact: true }).isVisible());
  await capture(page, "tabs-zoom-dark");
  for (let percent = 120; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await scale(percent / 100);
  }
  await panes(page);
  const close = panel.getByRole("button", { name: "Close tab", exact: true });
  const closeBox = await close.boundingBox();
  assert.ok(closeBox && closeBox.x >= 0 && closeBox.x + closeBox.width <= await page.evaluate(() => innerWidth));
  await capture(page, "tabs-native-200-percent");
  await close.click();
  await panel.locator("#file-source").getByText("alpha original", { exact: true }).waitFor();
  await menu("Reset zoom");
  await scale(1);
  await panel.getByRole("treeitem", { name: "beta.txt", exact: true }).click();
  await panel.locator("#file-source").getByText("beta original", { exact: true }).waitFor();
  await capture(page, "tabs-100-dark");
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
  await settings.getByRole("combobox", { name: "Appearance" }).selectOption("light");
  await page.keyboard.press("Escape");
  await capture(page, "tabs-zoom-light");
  await page.setViewportSize({ width: 390, height: 760 });
  await panes(page);
  await capture(page, "tabs-zoom-narrow-light");
  await page.keyboard.press("Control+Alt+a");
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  await menu("Zoom in");
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByText("Window zoom: 110%", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await prompt.inputValue(), "Keep this later draft");
  assert.deepEqual(approvals.at(-1), identity);
  assert.equal(consequential(commands).length, before);
  assert.equal(fixture.exchanges.length, exchanges);
  await desktop.close(true);
  desktop = await launch(); page = desktop.page;
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByText("Window zoom: 100%", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => devicePixelRatio), baseline.ratio);
  await page.keyboard.press("Escape");
  await desktop.close(true);
});

test("Project tabs reread selected files, reject stale previews and close the expected neighbor", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = await seed(profile);
  const desktop = await launch(), { page } = desktop;
  const held = Promise.withResolvers(), commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let delayed;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (delayed === undefined && command.kind === "previewFile" && command.path === "/project/alpha.txt") delayed = command.id;
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "filePreview" && event.id === delayed) held.resolve(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1500, height: 900 });
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  const tabs = panel.getByRole("tablist", { name: "Open files" });
  const tab = name => tabs.getByRole("tab", { name, exact: true });
  const item = name => panel.getByRole("treeitem", { name, exact: true });
  const close = name => tabs.getByRole("button", { name: "Close " + name, exact: true });
  const preview = text => source.getByText(text, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await item("alpha.txt").click();
  const release = await held.promise;
  await item("beta.txt").click();
  await preview("beta original");
  release();
  assert.equal(await tab("beta.txt").getAttribute("aria-selected"), "true");
  assert.equal(await source.textContent(), "beta original");
  assert.equal(await tabs.getByRole("tab").count(), 2);
  assert.deepEqual(commands.filter(command => command.kind === "previewFile").map(command => command.path), ["/project/alpha.txt", "/project/beta.txt"]);
  await writeFile(join(root, "alpha.txt"), "alpha changed on disk");
  await tab("alpha.txt").click();
  await preview("alpha changed on disk");
  await item("alpha.txt").click();
  await preview("alpha changed on disk");
  assert.equal(await tabs.getByRole("tab").count(), 2, "Opening the same project path does not duplicate its tab");
  await unlink(join(root, "alpha.txt"));
  await tab("alpha.txt").click();
  const failure = panel.locator("#file-loading");
  await failure.getByRole("button", { name: "Retry preview", exact: true }).waitFor();
  assert.equal(await failure.evaluate(node => node.firstChild?.textContent), "The requested project path is unavailable. Check the path and try again.");
  assert.equal(await tab("alpha.txt").getAttribute("aria-selected"), "true");
  await writeFile(join(root, "alpha.txt"), "alpha recovered");
  await tab("alpha.txt").click();
  await preview("alpha recovered");
  const beforeClose = commands.filter(command => command.kind === "previewFile").length;
  await close("beta.txt").click();
  assert.equal(await source.textContent(), "alpha recovered");
  assert.equal(commands.filter(command => command.kind === "previewFile").length, beforeClose);
  await item("beta.txt").click();
  await preview("beta original");
  await item("gamma.txt").click();
  await preview("gamma original");
  await tab("beta.txt").click();
  await preview("beta original");
  await close("beta.txt").click();
  await preview("gamma original");
  assert.equal(await tab("gamma.txt").getAttribute("aria-selected"), "true");
  await close("gamma.txt").click();
  await preview("alpha recovered");
  await panel.getByRole("button", { name: "Enter full view", exact: true }).click();
  await close("alpha.txt").click();
  await panel.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await panel.getByRole("button", { name: "Enter full view", exact: true }).waitFor();
  assert.equal(await tabs.getByRole("tab").count(), 0);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep this draft");
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
