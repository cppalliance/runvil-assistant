import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
const focused = locator => locator.evaluate(node => document.activeElement === node);

async function observe(page, commands, approvals) {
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
  const protocol = await page.context().newCDPSession(page);
  try {
    const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), Buffer.from(data, "base64"));
  } finally { await protocol.detach(); }
}

async function menuFits(page, menu) {
  const box = await menu.boundingBox();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1
    && box.y + box.height <= viewport.height + 1, "The complete menu fits the visible viewport");
  await page.keyboard.press("End");
  const last = menu.locator("button:not(:disabled)").last();
  assert.ok(await focused(last));
  const item = await last.boundingBox();
  assert.ok(item && item.y >= box.y && item.y + item.height <= box.y + box.height + 1,
    "Keyboard navigation scrolls the final action into the visible menu");
}

test("Desktop menus navigate, restore draft focus and expose existing actions without deciding a pending approval", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], approvals = [];
  await observe(page, commands, approvals);
  await chooseModel(page);
  const prompt = page.locator("#prompt");
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Review contents") });
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  await prompt.fill("Review this file");
  await page.locator("#send").click();
  const approval = page.locator(".approval");
  await approval.getByText("/review.txt", { exact: true }).waitFor();
  const identity = structuredClone(approvals.at(-1)), before = consequential(commands).length;
  await prompt.fill("Keep this later draft");
  await prompt.evaluate(node => node.setSelectionRange(5, 9));
  await prompt.focus();
  await page.keyboard.press("Alt+v");
  const menu = page.getByRole("menu", { name: "View", exact: true });
  await menu.waitFor();
  const enabled = menu.locator("button:not(:disabled)");
  assert.ok(await focused(enabled.first()));
  await page.keyboard.press("ArrowUp"); assert.ok(await focused(enabled.last()));
  await page.keyboard.press("ArrowDown"); assert.ok(await focused(enabled.first()));
  await page.keyboard.press("End"); assert.ok(await focused(enabled.last()));
  await page.keyboard.press("Home"); assert.ok(await focused(enabled.first()));
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("menu", { name: "Edit", exact: true }).waitFor();
  await page.keyboard.press("ArrowRight"); await menu.waitFor();
  await page.keyboard.press("Escape"); await menu.waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node]),
    ["Keep this later draft", 5, 9, true]);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await menu.waitFor();
  await page.getByRole("button", { name: "View", exact: true }).click();
  await menu.waitFor({ state: "hidden" });
  assert.ok(await focused(prompt));

  await page.keyboard.press("Alt+v"); await menu.waitFor();
  await page.keyboard.press("End");
  const theme = await page.locator("html").getAttribute("data-theme");
  await page.keyboard.down("Enter");
  await menu.waitFor({ state: "hidden" });
  assert.notEqual(await page.locator("html").getAttribute("data-theme"), theme);
  assert.ok(await focused(prompt));
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.equal(await prompt.inputValue(), "Keep this later draft");
  assert.equal(consequential(commands).length, before, "Held menu Enter cannot submit the restored draft");

  await page.keyboard.press("Alt+h");
  await page.getByRole("menu", { name: "Help", exact: true }).waitFor();
  await page.keyboard.press("Enter");
  const help = page.getByRole("dialog", { name: "Keyboard Shortcuts", exact: true });
  await help.waitFor();
  const mappings = await help.locator("dt").evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.textContent, node.nextElementSibling?.textContent])));
  for (const [label, keys] of Object.entries({
    "Window zoom in": "Ctrl+=", "Window zoom out": "Ctrl+-", "Reset window zoom": "Ctrl+0",
    "Find in current view": "Ctrl+F", "Go to line (file preview)": "Ctrl+L",
    "Toggle sidebar": "Ctrl+B / Ctrl+Shift+S", "Keyboard Shortcuts": "Ctrl+/",
  })) assert.equal(mappings[label], keys, label);
  await page.keyboard.press("Escape"); await help.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+/"); await help.waitFor();
  await help.getByRole("button", { name: "Done", exact: true }).click();
  const action = async name => {
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await action("Files");
  const panel = page.locator("#file-viewer");
  await panel.waitFor();
  await action("Files full view");
  await panel.getByRole("button", { name: "Exit full view", exact: true }).waitFor();
  await action("Files"); await panel.waitFor({ state: "hidden" });
  await action("Activity"); await page.locator("#activity-overview").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#activity-overview").waitFor({ state: "hidden" });
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Keep this later draft");
  assert.deepEqual(approvals.at(-1), identity);
  assert.equal(consequential(commands).length, before);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});

test("Ctrl equals, minus and zero change native scale and View remains reachable at 200 percent and narrow width", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await observe(page, commands, []);
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep zoom draft");
  const menu = page.getByRole("menu", { name: "View", exact: true });
  await page.getByRole("button", { name: "View", exact: true }).click();
  await menu.getByText("Window zoom: 100%", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  const baseline = await page.evaluate(() => ({ ratio: devicePixelRatio, width: innerWidth, outerWidth, outerHeight }));
  const scale = async factor => {
    await page.waitForFunction(({ ratio, factor }) => Math.abs(devicePixelRatio / ratio - factor) < 0.015, { ratio: baseline.ratio, factor });
    const actual = await page.evaluate(() => ({ width: innerWidth, outerWidth, outerHeight }));
    assert.ok(Math.abs(actual.width - baseline.width / factor) <= 2);
    assert.equal(actual.outerWidth, baseline.outerWidth);
    assert.equal(actual.outerHeight, baseline.outerHeight);
  };
  await prompt.focus();
  await page.keyboard.press("Alt+v"); await menu.waitFor();
  await page.keyboard.press("Control+="); await scale(1.1);
  await menu.waitFor({ state: "hidden" });
  assert.ok(await focused(prompt), "Zoom from an open menu restores the draft focus");
  await page.keyboard.press("Control+-"); await scale(1);
  await page.keyboard.press("Control+="); await scale(1.1);
  await page.keyboard.press("Alt+v"); await menu.waitFor();
  await page.keyboard.press("Control+0"); await scale(1);
  await menu.waitFor({ state: "hidden" });
  assert.ok(await focused(prompt), "Reset from an open menu restores the draft focus");
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.waitFor();
  await page.keyboard.press("Control+="); await scale(1.1);
  assert.ok(await settings.isVisible());
  await page.keyboard.press("Control+0"); await scale(1);
  await page.keyboard.press("Escape");
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+="); await scale(percent / 100);
  }
  await page.keyboard.press("Alt+v");
  await menu.waitFor();
  await menuFits(page, menu);
  assert.ok(await menu.getByRole("menuitem", { name: "Zoom in", exact: true }).isDisabled());
  await capture(page, "menus-native-200");
  await menu.getByRole("menuitem", { name: "Reset zoom", exact: true }).click();
  await scale(1);
  await page.setViewportSize({ width: 390, height: 360 });
  await page.keyboard.press("Alt+v"); await menu.waitFor();
  await menuFits(page, menu);
  await capture(page, "menus-narrow");
  await page.keyboard.press("Home");
  assert.ok(await focused(menu.locator("button:not(:disabled)").first()));
  await page.keyboard.press("Escape"); await menu.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Keep zoom draft");
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
