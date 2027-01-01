import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const selection = prompt => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node, node.selectionDirection]);

async function capture(page, name) {
  if (!process.env.ASSISTANT_SCREENSHOT) return;
  const protocol = await page.context().newCDPSession(page);
  try {
    const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), Buffer.from(data, "base64"));
  } finally { await protocol.detach(); }
}

test("Help About shows the installed client version and returns the untouched draft after pointer and held-key dismissal", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => client.send(frame));
  });
  await page.reload(); await chooseModel(page);
  const installedVersion = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("plugin:app|version"));
  assert.match(installedVersion, /^\d+\.\d+\.\d+/);
  const prompt = page.locator("#prompt"), draft = ["Keep this unsent draft", 5, 9, true, "backward"];
  const about = page.getByRole("dialog", { name: "About Runvil Assistant", exact: true });
  const close = about.getByRole("button", { name: "Close", exact: true });
  await prompt.fill(draft[0]);
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await page.getByRole("menuitem", { name: "About Runvil Assistant", exact: true }).click();
  await about.getByText("Version " + installedVersion, { exact: true }).waitFor();
  assert.ok(await close.evaluate(node => document.activeElement === node));
  await close.click(); await about.waitFor({ state: "hidden" });
  assert.deepEqual(await selection(prompt), draft);

  await page.keyboard.press("Alt+h");
  await page.keyboard.press("End");
  await page.keyboard.down("Enter"); await about.waitFor();
  await page.keyboard.down("Enter");
  assert.ok(await about.isVisible(), "Held opening Enter cannot dismiss About");
  await page.keyboard.up("Enter");
  await page.keyboard.down("Enter"); await about.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.deepEqual(await selection(prompt), draft);

  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  for (const theme of ["light", "dark"]) {
    await page.keyboard.press("Control+,");
    await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
    await settings.getByRole("combobox", { name: "Appearance" }).selectOption(theme);
    await page.keyboard.press("Escape"); await settings.waitFor({ state: "hidden" });
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 758 });
      await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
      await page.keyboard.press("Alt+h"); await page.keyboard.press("End"); await page.keyboard.press("Enter");
      await about.getByText("Version " + installedVersion, { exact: true }).waitFor();
      const bounds = await about.evaluate(node => {
        const { x, y, right, bottom } = node.getBoundingClientRect();
        return { x, y, right, bottom, width: innerWidth, height: innerHeight, overflow: node.scrollWidth - node.clientWidth };
      });
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height + 1, JSON.stringify(bounds));
      assert.ok(bounds.overflow <= 1, "About has no horizontal clipping");
      const button = await close.boundingBox();
      assert.ok(button && button.y >= 0 && button.y + button.height <= bounds.height + 1);
      await capture(page, "about-" + theme + "-" + width);
      await page.keyboard.press("Escape"); await about.waitFor({ state: "hidden" });
      assert.deepEqual(await selection(prompt), draft);
    }
  }
  assert.deepEqual(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
