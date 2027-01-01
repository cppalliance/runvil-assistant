import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
const selection = prompt => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node, node.selectionDirection]);
const labels = help => help.locator("dt:visible").allTextContents();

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
  const protocol = await page.context().newCDPSession(page);
  try {
    const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), Buffer.from(data, "base64"));
  } finally { await protocol.detach(); }
}

test("shortcut help filters existing descriptions and keys without executing, and restores selection after held keys", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await observe(page, commands);
  await chooseModel(page);
  const prompt = page.locator("#prompt");
  const help = page.getByRole("dialog", { name: "Keyboard Shortcuts", exact: true });
  const query = help.getByLabel("Search shortcuts", { exact: true });
  const done = help.getByRole("button", { name: "Done", exact: true });
  const draft = ["Keep this unsent draft", 5, 9, true, "backward"];
  await prompt.fill(draft[0]);
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  await page.keyboard.press("Control+/");
  await help.waitFor();
  assert.ok(await query.evaluate(node => document.activeElement === node));
  const all = await labels(help);
  assert.ok(all.length > 20);
  await query.fill("  ZoOm  ");
  assert.deepEqual(await labels(help), ["Window zoom in", "Window zoom out", "Reset window zoom"]);
  assert.equal(await help.locator("dd:visible").count(), 3);
  // Assistive hints and visible shortcut search must lead to the same action.
  for (const [selector, action] of [
    ["#find .next", "Find next match (Find open)"],
    ["#find .previous", "Find previous match (Find open)"],
    ["#attach", "Attach files (Message or outside text controls)"],
    ["#choose", "Select model"],
  ]) {
    const shortcuts = await page.locator(selector).getAttribute("aria-keyshortcuts");
    assert.ok(shortcuts, action + " exposes its keyboard alternatives");
    for (const shortcut of shortcuts.split(" ")) {
      await query.fill(shortcut.replace("Control", "Ctrl").replace("Meta", "Cmd"));
      assert.ok((await labels(help)).includes(action), shortcut + " finds " + action);
    }
  }
  for (const shortcut of ["Ctrl+Shift+A", "Cmd+Shift+A"]) {
    await query.fill(shortcut);
    assert.deepEqual(await labels(help), ["Archive or restore current chat (when available)"]);
  }
  await query.fill("cmd+shift+m");
  assert.deepEqual(await labels(help), ["Select model"]);
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.ok(await help.isVisible());
  assert.equal(await page.locator("dialog[open]").count(), 1);
  await query.evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
  });
  assert.ok(await help.isVisible());
  await query.evaluate(node => node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await query.fill("no shortcut has this name");
  await help.getByText("No shortcuts found", { exact: true }).waitFor();
  assert.deepEqual(await labels(help), []);
  assert.equal(await help.locator("dd:visible").count(), 0);
  await query.focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  assert.equal(await query.inputValue(), "");
  assert.deepEqual(await labels(help), all);
  assert.ok(await query.evaluate(node => document.activeElement === node));
  await query.fill("zoom");
  await page.keyboard.press("Escape");
  await help.waitFor({ state: "hidden" });
  assert.deepEqual(await selection(prompt), draft, "One Escape closes a nonempty search and restores the draft selection");

  await page.getByRole("button", { name: "Help", exact: true }).click();
  await page.getByRole("menuitem", { name: "Keyboard Shortcuts", exact: true }).click();
  await help.waitFor();
  assert.equal(await query.inputValue(), "");
  assert.deepEqual(await labels(help), all);
  assert.ok(await query.evaluate(node => document.activeElement === node));
  await done.click();
  await help.waitFor({ state: "hidden" });
  assert.deepEqual(await selection(prompt), draft);

  await page.keyboard.press("Alt+h");
  await page.getByRole("menu", { name: "Help", exact: true }).waitFor();
  await page.keyboard.down("Enter");
  await help.waitFor();
  await page.keyboard.down("Enter");
  assert.ok(await help.isVisible(), "Held menu Enter cannot immediately submit the help form");
  await page.keyboard.up("Enter");
  await done.focus();
  await page.keyboard.down("Enter");
  await help.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.deepEqual(await selection(prompt), draft);
  assert.deepEqual(consequential(commands), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("shortcut search dismissal leaves the pending approval, later draft and original turn untouched", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], approvals = [];
  await observe(page, commands, approvals);
  await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Review contents") });
  await page.locator("#selected").getByText("review.txt", { exact: true }).waitFor();
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  const prompt = page.locator("#prompt");
  await prompt.fill("Review this file");
  await page.locator("#send").click();
  const approval = page.locator(".approval");
  await approval.getByText("/review.txt", { exact: true }).waitFor();
  const identity = structuredClone(approvals.at(-1));
  const before = consequential(commands).length;
  await prompt.fill("Keep this later draft");
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  await page.keyboard.press("Control+/");
  const help = page.getByRole("dialog", { name: "Keyboard Shortcuts", exact: true });
  const query = help.getByLabel("Search shortcuts", { exact: true });
  await query.fill("Stop a reply");
  assert.deepEqual(await labels(help), ["Stop a reply"]);
  await page.keyboard.press("Enter");
  assert.ok(await help.isVisible());
  await page.keyboard.down("Escape");
  await help.waitFor({ state: "hidden" });
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await approval.getByRole("button", { name: "Deny", exact: true }).waitFor();
  assert.deepEqual(await selection(prompt), ["Keep this later draft", 5, 9, true, "backward"]);
  assert.deepEqual(approvals.at(-1), identity);
  assert.equal(consequential(commands).length, before);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});

test("shortcut search remains readable and dismissible at native 200 percent zoom and narrow width", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep layout draft");
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menu", { name: "View", exact: true }).getByText("Window zoom: 100%", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  const baseline = await page.evaluate(() => devicePixelRatio);
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await page.waitForFunction(({ baseline, percent }) => Math.abs(devicePixelRatio / baseline - percent / 100) < 0.015, { baseline, percent });
  }
  const help = page.getByRole("dialog", { name: "Keyboard Shortcuts", exact: true });
  const query = help.getByLabel("Search shortcuts", { exact: true });
  const fits = async () => {
    const bounds = await help.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom,
        width: innerWidth, height: innerHeight, overflow: node.scrollWidth - node.clientWidth };
    });
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height + 1, JSON.stringify(bounds));
    assert.ok(bounds.overflow <= 1, "Help has no horizontal clipping");
    await query.fill("Find previous match");
    assert.deepEqual(await labels(help), ["Find previous match (Find open)"]);
    const keys = help.locator("dd:visible kbd");
    assert.equal(await keys.count(), 3);
    for (const key of await keys.all()) {
      const box = await key.boundingBox();
      assert.ok(box && box.x >= bounds.x && box.x + box.width <= bounds.right + 1, "Every shortcut remains readable without horizontal scrolling");
    }
    await help.getByRole("button", { name: "Done", exact: true }).focus();
    const box = await help.getByRole("button", { name: "Done", exact: true }).boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= bounds.height + 1, "Done scrolls into the viewport");
  };
  await prompt.focus();
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  await page.keyboard.press("Control+/");
  await help.waitFor();
  await fits();
  await capture(page, "keyboard-help-native-200");
  await page.keyboard.press("Escape");
  await help.waitFor({ state: "hidden" });
  assert.deepEqual(await selection(prompt), ["Keep layout draft", 5, 9, true, "backward"]);
  await page.keyboard.press("Control+0");
  await page.waitForFunction(baseline => Math.abs(devicePixelRatio / baseline - 1) < 0.015, baseline);
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
  await settings.getByRole("combobox", { name: "Appearance" }).selectOption("light");
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 390, height: 360 });
  await prompt.focus();
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  await page.keyboard.press("Control+/");
  await help.waitFor();
  await fits();
  await capture(page, "keyboard-help-narrow");
  await help.getByRole("button", { name: "Done", exact: true }).click();
  await help.waitFor({ state: "hidden" });
  assert.deepEqual(await selection(prompt), ["Keep layout draft", 5, 9, true, "backward"]);
  await page.keyboard.press("Control+,");
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
  await settings.getByRole("combobox", { name: "Appearance" }).selectOption("dark");
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "hidden" });
  await prompt.focus();
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward"));
  await page.keyboard.press("Control+/");
  await help.waitFor();
  await fits();
  await capture(page, "keyboard-help-narrow-dark");
  await page.keyboard.press("Escape");
  await help.waitFor({ state: "hidden" });
  assert.deepEqual(await selection(prompt), ["Keep layout draft", 5, 9, true, "backward"]);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
