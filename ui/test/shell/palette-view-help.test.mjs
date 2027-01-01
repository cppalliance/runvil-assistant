import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
const selection = prompt => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node]);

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

function picker(page) {
  const dialog = page.getByRole("dialog", { name: "Command palette", exact: true });
  const query = dialog.getByRole("combobox", { name: "Search commands", exact: true });
  const open = async () => { await page.keyboard.press("Control+Shift+p"); await dialog.waitFor(); };
  const select = async title => {
    await query.fill(title);
    assert.equal(await dialog.getByRole("option").count(), 1, title + " uniquely identifies an available command");
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "hidden" });
  };
  return { dialog, query, open, select, run: async title => { await open(); await select(title); } };
}

async function capture(page, name) {
  if (!process.env.ASSISTANT_SCREENSHOT) return;
  const protocol = await page.context().newCDPSession(page);
  try {
    const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), Buffer.from(data, "base64"));
  } finally { await protocol.detach(); }
}

async function fits(dialog) {
  const bounds = await dialog.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom,
      width: innerWidth, height: innerHeight, overflow: node.scrollWidth - node.clientWidth };
  });
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height + 1, JSON.stringify(bounds));
  assert.ok(bounds.overflow <= 1, "The palette has no horizontal clipping");
}

test("palette zoom changes native scale, omits bounded directions and keeps reset reachable", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await observe(page, commands);
  const prompt = page.locator("#prompt"), palette = picker(page);
  await prompt.fill("Keep zoom palette draft");
  await prompt.evaluate(node => node.setSelectionRange(5, 9));
  // Wait for the native owner's startup acknowledgement before taking a scale baseline.
  await page.keyboard.press("Alt+v");
  await page.getByRole("menu", { name: "View", exact: true }).getByText("Window zoom: 100%", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  const baseline = await page.evaluate(() => ({ ratio: devicePixelRatio, width: innerWidth, outerWidth, outerHeight }));
  const scale = async percent => {
    await page.waitForFunction(({ ratio, percent }) => Math.abs(devicePixelRatio / ratio - percent / 100) < 0.015,
      { ratio: baseline.ratio, percent });
    const actual = await page.evaluate(() => ({ width: innerWidth, outerWidth, outerHeight }));
    assert.ok(Math.abs(actual.width - baseline.width / (percent / 100)) <= 2);
    assert.equal(actual.outerWidth, baseline.outerWidth);
    assert.equal(actual.outerHeight, baseline.outerHeight);
  };
  await palette.open();
  await palette.query.fill("  ZoOm  ");
  assert.deepEqual(await palette.dialog.getByRole("option").evaluateAll(rows => rows.map(row => row.querySelector(".command-title").textContent)),
    ["Zoom in", "Zoom out", "Reset zoom"]);
  await palette.select("Zoom in"); await scale(110);
  await palette.run("Zoom out"); await scale(100);
  for (let percent = 110; percent <= 200; percent += 10) {
    await palette.run("Zoom in"); await scale(percent);
  }
  await palette.open(); await palette.query.fill("zoom");
  assert.equal(await palette.dialog.getByRole("option").filter({ hasText: "Zoom in" }).count(), 0);
  assert.equal(await palette.dialog.getByRole("option").count(), 2);
  await fits(palette.dialog);
  await capture(page, "palette-view-native-200");
  await palette.select("Reset zoom"); await scale(100);
  for (let percent = 90; percent >= 50; percent -= 10) {
    await palette.run("Zoom out"); await scale(percent);
  }
  await palette.open(); await palette.query.fill("zoom");
  assert.equal(await palette.dialog.getByRole("option").filter({ hasText: "Zoom out" }).count(), 0);
  assert.equal(await palette.dialog.getByRole("option").count(), 2);
  await palette.select("Reset zoom"); await scale(100);
  assert.deepEqual(await selection(prompt), ["Keep zoom palette draft", 5, 9, true]);
  await page.setViewportSize({ width: 390, height: 360 });
  await palette.open(); await palette.query.fill("zoom");
  await fits(palette.dialog);
  await capture(page, "palette-view-narrow");
  await page.keyboard.press("Escape"); await palette.dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await selection(prompt), ["Keep zoom palette draft", 5, 9, true]);
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("palette full screen restores native placement and shares sidebar and theme actions", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await observe(page, commands);
  const prompt = page.locator("#prompt"), palette = picker(page);
  await prompt.fill("Keep window palette draft");
  await prompt.evaluate(node => node.setSelectionRange(5, 9));
  await page.keyboard.press("Alt+v");
  const menu = page.getByRole("menu", { name: "View", exact: true });
  await menu.getByRole("menuitem", { name: "Enter full screen", exact: true }).waitFor();
  const fullscreenReady = async label => {
    await page.waitForFunction(label => Array.from(document.querySelectorAll('.app-menu [role="menuitem"]'))
      .some(item => item.getAttribute("aria-label") === label && !item.disabled), label);
  };
  await fullscreenReady("Enter full screen");
  await menu.getByText("Window zoom: 100%", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  // No emulated viewport: these are the actual native window bounds.
  const baseline = await page.evaluate(() => ({ x: screenX, y: screenY, width: outerWidth, height: outerHeight, ratio: devicePixelRatio }));
  const state = async expected => {
    await page.waitForFunction(async value => await window.__TAURI_INTERNALS__.invoke("plugin:window|is_fullscreen", { label: "main" }) === value, expected);
    assert.equal(await page.evaluate(() => devicePixelRatio), baseline.ratio);
  };
  await palette.run("Toggle full screen"); await state(true);
  await page.waitForFunction(() => Math.abs(outerWidth - screen.width) <= 2 && Math.abs(outerHeight - screen.height) <= 2);
  assert.deepEqual(await selection(prompt), ["Keep window palette draft", 5, 9, true]);
  await capture(page, "palette-full-screen");
  // The native flag/placement can precede the owner's final confirmation.
  await page.keyboard.press("Alt+v"); await fullscreenReady("Exit full screen");
  await page.keyboard.press("Escape");
  await palette.run("Toggle full screen"); await state(false);
  await page.waitForFunction(original => Math.abs(outerWidth - original.width) <= 2 && Math.abs(outerHeight - original.height) <= 2
    && Math.abs(screenX - original.x) <= 2 && Math.abs(screenY - original.y) <= 2, baseline);
  const sidebar = page.locator("#sidebar"), visible = await sidebar.isVisible();
  await palette.run("Toggle sidebar");
  await sidebar.waitFor({ state: visible ? "hidden" : "visible" });
  assert.equal(await sidebar.isVisible(), !visible);
  await palette.run("Toggle sidebar");
  await sidebar.waitFor({ state: visible ? "visible" : "hidden" });
  assert.equal(await sidebar.isVisible(), visible);
  const theme = await page.locator("html").getAttribute("data-theme");
  await palette.run("Toggle theme");
  await page.waitForFunction(theme => document.documentElement.dataset.theme !== theme, theme);
  assert.notEqual(await page.locator("html").getAttribute("data-theme"), theme);
  await palette.run("Toggle theme");
  await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
  assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
  assert.deepEqual(await selection(prompt), ["Keep window palette draft", 5, 9, true]);
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("palette hands keyboard help focus back without submitting or changing a pending approval", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], approvals = [];
  await observe(page, commands, approvals); await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Review contents") });
  await page.locator("#selected").getByText("review.txt", { exact: true }).waitFor();
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  const prompt = page.locator("#prompt"), palette = picker(page);
  await prompt.fill("Review file"); await page.locator("#send").click();
  const approval = page.locator(".approval");
  await approval.getByText("/review.txt", { exact: true }).waitFor();
  const identity = structuredClone(approvals.at(-1)), before = consequential(commands).length;
  const draft = ["Keep this later draft", 5, 9, true];
  await prompt.fill(draft[0]); await prompt.evaluate(node => node.setSelectionRange(5, 9));
  const help = page.getByRole("dialog", { name: "Keyboard Shortcuts", exact: true });
  const query = help.getByLabel("Search shortcuts", { exact: true });
  const done = help.getByRole("button", { name: "Done", exact: true });
  await palette.open(); await palette.query.fill("Keyboard Shortcuts");
  await page.keyboard.down("Enter"); await help.waitFor();
  await page.keyboard.down("Enter");
  assert.ok(await help.isVisible());
  assert.equal(await page.locator("dialog[open]").count(), 1);
  assert.ok(await query.evaluate(node => document.activeElement === node));
  await page.keyboard.up("Enter");
  await page.keyboard.press("Control+Shift+p");
  assert.equal(await palette.dialog.isVisible(), false, "Help retains modal ownership");
  await query.fill("Stop a reply");
  assert.deepEqual(await help.locator("dt:visible").allTextContents(), ["Stop a reply"]);
  await page.keyboard.press("Enter"); assert.ok(await help.isVisible());
  await page.keyboard.down("Escape"); await help.waitFor({ state: "hidden" });
  await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.deepEqual(await selection(prompt), draft);
  await palette.run("Keyboard Shortcuts"); await help.waitFor();
  assert.equal(await query.inputValue(), "");
  await page.keyboard.press("Tab");
  assert.ok(await done.evaluate(node => document.activeElement === node));
  await page.keyboard.down("Enter"); await help.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.deepEqual(await selection(prompt), draft);
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  assert.deepEqual(approvals.at(-1), identity);
  assert.equal(consequential(commands).length, before);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
