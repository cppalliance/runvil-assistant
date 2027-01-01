import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";
const options = { skip: process.platform !== "win32", timeout: 55000 };

test("command palette preserves drafts, IME, focus and existing picker handoffs without sending", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), palette = page.getByRole("dialog", { name: "Search", exact: true });
  const query = palette.getByRole("combobox", { name: "Search commands" });
  const open = async () => { await page.keyboard.press("Control+Shift+p"); await palette.waitFor(); };
  const select = async name => { await query.fill(name); await query.press("Enter"); await palette.waitFor({ state: "hidden" }); };
  await prompt.fill("Keep this draft"); await prompt.evaluate(node => node.setSelectionRange(5, 9));
  await open();
  const results = palette.getByRole("listbox", { name: "Commands", exact: true });
  assert.ok(await results.getByRole("group", { name: "Chat", exact: true }).count());
  await query.press("Tab");
  assert.equal(await results.evaluate(node => document.activeElement === node), true);
  await results.press("End");
  assert.equal(await results.getByRole("option").last().getAttribute("aria-selected"), "true");
  await results.press("Home");
  assert.equal(await results.getByRole("option").first().getAttribute("aria-selected"), "true");
  await results.press("Shift+Tab");
  await query.fill("model");
  assert.ok(await results.locator("strong").count());
  await query.press("Home");
  assert.equal(await query.evaluate(node => node.selectionStart), 0);
  await query.fill("");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await palette.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT + `/command-palette-${theme}-${width}.png`, scale: "css" });
    }
  }
  await page.setViewportSize({ width: 1121, height: 900 });
  await query.fill("Settings");
  await query.evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
  });
  assert.equal(await palette.isVisible(), true);
  await query.evaluate(node => node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await page.keyboard.press("Escape"); await palette.waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node]), ["Keep this draft", 5, 9, true]);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Command palette…", exact: true }).click();
  await query.fill("no such action"); await palette.getByText("No matching commands", { exact: true }).waitFor();
  await query.fill("Settings"); await page.keyboard.down("Enter");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await settings.waitFor(); await page.keyboard.down("Enter");
  assert.equal(await settings.isVisible(), true); assert.equal(await page.locator("dialog[open]").count(), 1);
  await page.keyboard.up("Enter");
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
  await settings.getByRole("combobox", { name: "Appearance" }).selectOption("light");
  await page.keyboard.press("Escape");
  await prompt.focus(); await open();
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT + "/command-palette-light.png", scale: "css" });
  await page.keyboard.press("Escape");
  await prompt.focus(); await page.keyboard.press("Control+k"); await page.locator("#switcher").waitFor();
  assert.equal(await palette.isVisible(), true);
  assert.equal(await page.locator("#command-palette").isVisible(), false);
  assert.equal(await page.locator("#chat-search").isVisible(), true); await page.keyboard.press("Escape");
  await open(); await select("Toggle Files"); await page.locator("#file-viewer").waitFor();
  assert.equal(await prompt.inputValue(), "Keep this draft");
  await page.keyboard.press("Control+Alt+b");
  await prompt.focus(); await open(); await select("Activity"); await page.locator("#activity-overview").waitFor();
  await page.keyboard.press("Control+Shift+p"); assert.equal(await palette.isVisible(), false);
  await page.keyboard.press("Escape"); await prompt.focus();
  await page.locator("#source").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Find this phrase") });
  await page.getByRole("button", { name: "Open file note.txt", exact: true }).click();
  await page.locator("#file-source").focus(); await open(); await select("Find in current view");
  await page.locator("#file-preview-pane #find").waitFor();
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.deepEqual(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("palette omits unavailable model action and cannot answer or stop a pending review", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload(); await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Review contents") });
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  const prompt = page.locator("#prompt"); await prompt.fill("Review file"); await page.locator("#send").click();
  await page.locator(".approval").getByText("/review.txt", { exact: true }).waitFor();
  await prompt.fill("Later follow-up"); await page.keyboard.press("Control+Shift+p");
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  assert.equal(await palette.getByRole("option").filter({ hasText: "Choose model" }).count(), 0);
  await page.keyboard.press("Escape"); await palette.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Later follow-up");
  assert.deepEqual(commands.filter(command => ["decide", "stop"].includes(command.kind)), []);
  assert.equal(commands.filter(command => command.kind === "ask").length, 1);
  await desktop.close(true);
});
