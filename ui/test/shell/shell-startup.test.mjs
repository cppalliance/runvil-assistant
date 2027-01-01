import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 60000 };
const settled = page => page.waitForFunction(() => document.querySelector("#connection").textContent === "", undefined, { polling: 100 });

async function capture(page, name) {
  if (!process.env.ASSISTANT_SCREENSHOT) return;
  const protocol = await page.context().newCDPSession(page);
  try {
    const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), Buffer.from(data, "base64"));
  } finally { await protocol.detach(); }
}

test("startup isolates the workspace, exposes initial failure, and never covers reconnect recovery", options, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  let hold = true, client, server;
  const frames = [], commands = [];
  const established = Promise.withResolvers();
  await page.routeWebSocket("**/socket", connection => {
    client = connection;
    server = connection.connectToServer();
    const peer = server;
    connection.onMessage(frame => { commands.push(JSON.parse(frame)); peer.send(frame); });
    peer.onMessage(frame => hold ? frames.push(frame) : connection.send(frame));
    established.resolve();
  });
  await page.reload();
  await established.promise;
  await page.locator("#startup").waitFor();
  assert.equal(await page.locator("main").evaluate(node => node.inert), true);
  assert.equal(await page.getByRole("button", { name: "Close window" }).isVisible(), true);
  await page.keyboard.press("Control+Comma");
  assert.equal(await page.locator("#settings").evaluate(node => node.open), false);
  await capture(page, "startup-wait");
  await Promise.all([client.close(), server.close()]);
  await page.getByRole("button", { name: "Reconnect", exact: true }).waitFor();
  assert.equal(await page.locator("#startup").isVisible(), false);
  await page.locator("#prompt").fill("Keep the draft through connection recovery");
  hold = false;
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await settled(page);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep the draft through connection recovery");
  hold = true;
  await Promise.all([client.close(), server.close()]);
  await page.waitForFunction(() => document.querySelector("#connection").textContent !== "", undefined, { polling: 100 });
  assert.equal(await page.locator("#startup").isVisible(), false);
  assert.equal(await page.locator("main").evaluate(node => node.inert), false);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length, 0);
  await desktop.close(true);
});

test("native Close stays available while the first handshake is pending", options, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.routeWebSocket("**/socket", () => {});
  await page.reload();
  await page.locator("#startup").waitFor();
  const close = page.getByRole("button", { name: "Close window" });
  await close.focus();
  assert.equal(await close.evaluate(node => document.activeElement === node), true);
  assert.equal(await page.getByRole("button", { name: "Minimize", exact: true }).isVisible(), true);
  await desktop.close(true);
});

test("light and dark surfaces resize coherently and System and reduced motion follow the device", options, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  for (const theme of ["light", "dark"]) {
    await page.locator("#prompt").click();
    await page.keyboard.press("Control+Comma");
    await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
    await page.locator("#settings-theme").selectOption(theme);
    await page.keyboard.press("Escape");
    for (const [name, width] of [["normal", 1100], ["narrow", 540]]) {
      await page.setViewportSize({ width, height: 800 });
      assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
      assert.equal(await page.locator("main").evaluate(node => getComputedStyle(node).backgroundColor), theme === "light" ? "rgb(255, 255, 255)" : "rgb(33, 33, 33)");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await capture(page, `shell-${theme}-${name}`);
    }
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.keyboard.press("Control+Comma");
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
  await page.locator("#settings-theme").selectOption("system");
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  assert.equal(await page.locator("#settings").evaluate(node => getComputedStyle(node).animationName), "none");
  assert.equal(await page.locator("#close-settings").evaluate(node => getComputedStyle(node).transitionDuration), "0s");
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await page.keyboard.press("Escape");
  await page.reload();
  await settled(page);
  assert.equal(await page.evaluate(() => localStorage.getItem("assistant.theme")), "system");
  await page.emulateMedia({ forcedColors: "active" });
  assert.equal(await page.locator("#sidebar").evaluate(node => getComputedStyle(node).scrollbarColor), "auto");
  await desktop.close(true);
});
