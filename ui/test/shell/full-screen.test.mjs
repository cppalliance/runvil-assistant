import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
const focused = locator => locator.evaluate(node => document.activeElement === node);

async function capture(page, name) {
  if (!process.env.ASSISTANT_SCREENSHOT) return;
  const protocol = await page.context().newCDPSession(page);
  try {
    const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), Buffer.from(data, "base64"));
  } finally { await protocol.detach(); }
}

test("Native full screen returns to prior window bounds and preserves menu, dialog, Files and approval identities", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], approvals = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "turn" && event.event.kind === "permission") approvals.push(event);
      client.send(frame);
    });
  });
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), menu = page.getByRole("menu", { name: "View", exact: true });
  await page.locator("#source").setInputFiles([
    { name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Review original snapshot") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("Other original snapshot") },
  ]);
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  await prompt.fill("Review this file"); await page.locator("#send").click();
  const approval = page.locator(".approval");
  await approval.getByText("/review.txt", { exact: true }).waitFor();
  const identity = structuredClone(approvals.at(-1)), before = consequential(commands).length;
  await prompt.fill("Keep full screen draft");
  await prompt.evaluate(node => node.setSelectionRange(5, 9));
  await prompt.focus(); await page.keyboard.press("Alt+v");
  await menu.getByRole("menuitem", { name: "Enter full screen", exact: true }).waitFor();
  await page.keyboard.press("Escape");

  // Never set a CDP viewport: observe the actual native state and window bounds.
  const baseline = await page.evaluate(() => ({ x: screenX, y: screenY, width: outerWidth, height: outerHeight, ratio: devicePixelRatio }));
  const state = async expected => {
    await page.waitForFunction(async value => await window.__TAURI_INTERNALS__.invoke("plugin:window|is_fullscreen", { label: "main" }) === value, expected);
    assert.equal(await page.evaluate(() => devicePixelRatio), baseline.ratio, "Full screen does not change window zoom");
    // The native state flag precedes the OS placement event. Observe the
    // completed visible transition before issuing the opposite command.
    if (expected) await page.waitForFunction(() => Math.abs(outerWidth - screen.width) <= 2 && Math.abs(outerHeight - screen.height) <= 2);
  };
  const restored = async () => {
    await state(false);
    await page.waitForFunction(original => Math.abs(outerWidth - original.width) <= 2 && Math.abs(outerHeight - original.height) <= 2
      && Math.abs(screenX - original.x) <= 2 && Math.abs(screenY - original.y) <= 2, baseline);
  };
  await state(false);
  await page.keyboard.press("Alt+v");
  await page.keyboard.press("F11"); await state(true);
  await menu.waitFor({ state: "hidden" });
  assert.ok(await focused(prompt));
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd]), [5, 9]);
  const full = await page.evaluate(() => ({ width: outerWidth, height: outerHeight, screenWidth: screen.width, screenHeight: screen.height }));
  assert.ok(Math.abs(full.width - full.screenWidth) <= 2 && Math.abs(full.height - full.screenHeight) <= 2,
    "Full screen occupies the native monitor bounds");
  await page.keyboard.press("Alt+v");
  await menu.getByRole("menuitem", { name: "Exit full screen", exact: true }).click();
  await restored();
  assert.ok(await focused(prompt));
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.waitFor();
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
  const appearance = settings.getByRole("combobox", { name: "Appearance" });
  await appearance.focus();
  await page.keyboard.press("F11"); await state(true);
  assert.ok(await settings.isVisible()); assert.ok(await focused(appearance));
  await capture(page, "full-screen-settings");
  await page.keyboard.press("F11"); await restored();
  assert.ok(await focused(appearance));
  await page.keyboard.press("Escape"); await settings.waitFor({ state: "hidden" });

  const panel = page.locator("#file-viewer");
  for (const name of ["review.txt", "other.txt"]) {
    await page.getByRole("button", { name: "Open file " + name, exact: true }).click();
  }
  await panel.getByRole("button", { name: "Enter full view", exact: true }).click();
  await page.keyboard.press("F11"); await state(true);
  await panel.getByRole("button", { name: "Exit full view", exact: true }).waitFor();
  assert.equal(await panel.getByRole("tab").count(), 2);
  assert.equal(await panel.getByRole("tab", { name: "other.txt", exact: true }).getAttribute("aria-selected"), "true");
  assert.equal(await panel.locator("#file-source").textContent(), "Other original snapshot");
  await capture(page, "full-screen-files");
  await page.keyboard.press("F11"); await restored();
  await page.keyboard.press("Control+Alt+a");
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Keep full screen draft");
  assert.deepEqual(approvals.at(-1), identity);
  assert.equal(consequential(commands).length, before);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
