import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { session } from "../desktop.mjs";

test("anchored model search preserves exact keyboard choice as providers arrive", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { launch } = await session(t);
  const { page } = await launch();
  const pending = [], commands = [];
  const longModel = "first/" + "long-model-name-".repeat(20);
  let socket;
  await page.routeWebSocket("**/socket", client => {
    socket = client; const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "browse") pending.push(command); else server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "ready") {
        event.providers = ["first", "second"];
        event.models = { default: longModel };
        client.send(JSON.stringify(event));
      }
      else client.send(frame);
    });
  });
  await page.reload(); await page.waitForFunction(() => document.getElementById("connection").textContent === "");
  const prompt = page.locator("#prompt"), trigger = page.getByTitle("Select model"), popup = page.locator("#picker");
  assert.equal(await page.locator("#model-name").textContent(), longModel);
  await prompt.click(); await prompt.fill("Keep this draft");
  await prompt.evaluate(node => node.setSelectionRange(2, 5));
  await prompt.press("Control+Shift+m");
  const search = page.getByRole("combobox", { name: "Search models" });
  await search.waitFor();
  await page.waitForFunction(() => !document.getElementById("catalog-status").hidden);
  assert.equal(pending.length, 1);
  socket.send(JSON.stringify({ kind: "catalog", id: pending[0].id, models: { "first/same": 8192 } }));
  await popup.getByRole("option").filter({ hasText: "first/same" }).waitFor();
  await search.fill("same");
  await page.waitForFunction(() => document.getElementById("catalog-status").textContent.includes("second"));
  socket.send(JSON.stringify({ kind: "catalog", id: pending[1].id, models: {
    "second/same": 32000,
    ...Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`second/same-${index}`, null])),
  } }));
  await popup.getByRole("option").filter({ hasText: "second/same" }).first().waitFor();
  assert.equal(await search.evaluate(node => document.activeElement === node), true);
  for (const theme of ["light", "dark"]) for (const width of [1121, 390]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.setViewportSize({ width, height: 800 });
    await search.press("ArrowLeft");
    await popup.evaluate(async node => {
      await Promise.all(node.getAnimations({ subtree: true }).filter(animation =>
        Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {})));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const box = await popup.boundingBox(); assert.ok(box.x >= 0 && box.y >= 44 && box.x + box.width <= width);
    const choose = await trigger.boundingBox();
    assert.ok(choose.width <= 256 && choose.x >= 0 && choose.x + choose.width <= width, JSON.stringify({ theme, width, choose }));
    const footer = await popup.locator(".dialog-actions").boundingBox();
    assert.ok(footer.y >= box.y && footer.y + footer.height <= box.y + box.height);
    const list = popup.getByRole("listbox");
    assert.ok(await list.evaluate(node => { node.scrollTop = 20; const scrolls = node.scrollTop > 0; node.scrollTop = 0; return scrolls; }));
    if (process.env.ASSISTANT_SCREENSHOT) {
      const cdp = await page.context().newCDPSession(page);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(join(process.env.ASSISTANT_SCREENSHOT, `model-picker-${theme}-${width}.png`), Buffer.from(data, "base64")); await cdp.detach();
    }
  }
  await search.press("Enter"); await popup.waitFor({ state: "hidden" });
  assert.equal(await page.locator("#model-name").textContent(), "first/same"); assert.equal(await prompt.inputValue(), "Keep this draft");
  await trigger.click(); await page.getByRole("button", { name: "Refresh models" }).click();
  await search.press("Escape"); await popup.waitFor({ state: "hidden" });
  assert.ok(commands.some(command => command.kind === "cancelBrowse"));
  assert.equal(commands.some(command => command.kind === "ask"), false);
});
