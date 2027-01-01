import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const selection = node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection];

async function interceptSaves(page) {
  await page.evaluate(async () => {
    const original = window.fetch;
    window.navigationSaves = [];
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.navigationSaves.push(JSON.parse(request.body));
      return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), { headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (window.navigationSaves.length !== 1 || window.navigationSaves[0].text !== null) throw Error("Save interception failed; chooser gestures are unsafe");
    window.navigationSaves = [];
  });
}

async function capture(page, name) {
  if (!process.env.ASSISTANT_SCREENSHOT) return;
  const protocol = await page.context().newCDPSession(page);
  try {
    const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), Buffer.from(data, "base64"));
  } finally { await protocol.detach(); }
}

test("next approval cycles exact live cards and retains the newest draft selection across ordinary visits", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload(); await chooseModel(page);
  await interceptSaves(page);
  await page.setViewportSize({ width: 1121, height: 800 });
  const prompt = page.locator("#prompt");
  const approval = page.getByRole("region", { name: "Permission requested · Read", exact: true });
  const focused = async path => {
    await approval.getByText(path, { exact: true }).waitFor();
    assert.ok(await approval.evaluate(node => node === document.activeElement));
  };
  for (const name of ["Alpha", "Beta", "Gamma"]) {
    if (name !== "Alpha") { await page.keyboard.press("Control+n"); await chooseModel(page); }
    fixture.requestCommands({ path: `/${name}.txt` });
    await prompt.fill(`${name} request`); await prompt.press("Enter");
    await approval.getByText(`/${name}.txt`, { exact: true }).waitFor();
    await prompt.fill(`${name} follow-up draft`);
    await prompt.evaluate(node => node.setSelectionRange(2, 7, "backward"));
  }
  await page.keyboard.press("Control+Alt+a"); await focused("/Gamma.txt");
  await page.keyboard.press("Control+Alt+Shift+a"); await focused("/Beta.txt");
  assert.deepEqual(await prompt.evaluate(selection), ["Beta follow-up draft", 2, 7, "backward"]);
  await page.keyboard.press("Control+Alt+Shift+a"); await focused("/Alpha.txt");
  await page.keyboard.press("Control+Alt+Shift+a"); await focused("/Gamma.txt");

  // An ordinary visit owns the next capture even when text never changes.
  await page.getByRole("button", { name: "Beta request", exact: true }).click();
  await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(9, 14, "forward"));
  await page.getByRole("button", { name: "Gamma request", exact: true }).click();
  await page.keyboard.press("Control+Alt+Shift+a"); await focused("/Beta.txt");
  assert.deepEqual(await prompt.evaluate(selection), ["Beta follow-up draft", 9, 14, "forward"]);

  await page.keyboard.down("Control"); await page.keyboard.down("Alt"); await page.keyboard.down("Shift");
  await page.keyboard.down("a"); await focused("/Alpha.txt");
  await page.keyboard.down("a"); await focused("/Alpha.txt");
  await page.keyboard.up("a"); await page.keyboard.up("Shift"); await page.keyboard.up("Alt"); await page.keyboard.up("Control");
  await prompt.dispatchEvent("keydown", { key: "a", code: "KeyA", ctrlKey: true, altKey: true, shiftKey: true, isComposing: true });
  await focused("/Alpha.txt");

  await page.keyboard.press("Control+Shift+p");
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  const query = palette.getByRole("combobox", { name: "Search commands" });
  await query.fill("Next approval");
  await query.press("Control+Alt+Shift+a");
  assert.ok(await palette.isVisible());
  await query.press("Enter"); await palette.waitFor({ state: "hidden" });
  await focused("/Gamma.txt");
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.keyboard.press("Control+Alt+Shift+a");
  assert.ok(await page.locator(".app-menu:popover-open").isVisible());
  assert.equal(await prompt.inputValue(), "Gamma follow-up draft");
  await page.keyboard.press("Escape");
  await capture(page, "approval-next-wide");

  // Collapsed navigation and a narrow Files overlay do not hide eligible chats.
  await page.keyboard.press("Control+b");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator("#source").setInputFiles({ name: "private.txt", mimeType: "text/plain", buffer: Buffer.from("Private draft") });
  await page.getByRole("button", { name: "Open file private.txt", exact: true }).click();
  await page.locator("#file-source").waitFor();
  await page.keyboard.press("Control+Alt+Shift+a"); await focused("/Beta.txt");
  assert.ok(await page.locator("#file-viewer").isHidden());
  await capture(page, "approval-next-narrow");
  assert.deepEqual(commands.filter(command => ["ask", "decide", "stop", "steer", "askQueued"].includes(command.kind)).map(command => command.kind), ["ask", "ask", "ask"]);
  assert.equal(fixture.exchanges.length, 3);
  assert.deepEqual(await page.evaluate(() => window.navigationSaves), []);
  await desktop.close(true);
});

test("a palette offer whose approval stops cannot select a different approval", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  let host;
  const stopped = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    host = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); host.send(frame); });
    host.onMessage(frame => {
      const event = JSON.parse(frame);
      client.send(frame);
      if (event.kind === "turn" && event.event.kind === "stopped") stopped.resolve();
    });
  });
  await page.reload(); await chooseModel(page);
  await interceptSaves(page);
  const prompt = page.locator("#prompt");
  for (const name of ["First", "Second"]) {
    if (name === "Second") { await page.keyboard.press("Control+n"); await chooseModel(page); }
    fixture.requestCommands({ path: `/${name}.txt` });
    await prompt.fill(`${name} review`); await prompt.press("Enter");
    await page.locator(".approval").getByText(`/${name}.txt`, { exact: true }).waitFor();
  }
  await page.keyboard.press("Control+n"); await prompt.fill("Keep the current draft");
  await prompt.evaluate(node => node.setSelectionRange(3, 8, "backward"));
  await page.keyboard.press("Control+Shift+p");
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  const query = palette.getByRole("combobox", { name: "Search commands" });
  await query.fill("Next approval");
  const offered = palette.getByRole("option").filter({ hasText: "Second review" });
  await offered.waitFor();
  const second = commands.filter(command => command.kind === "ask").at(-1);
  host.send(JSON.stringify({ kind: "stop", key: { thread: second.thread, id: second.id } }));
  await stopped.promise;
  await page.waitForFunction(() => !Array.from(document.querySelectorAll("nav .chat.waiting")).some(node => node.textContent.includes("Second review")));
  await query.press("Enter");
  assert.ok(await palette.isVisible());
  assert.equal(await prompt.inputValue(), "Keep the current draft");
  await page.keyboard.press("Escape");
  assert.deepEqual(await prompt.evaluate(selection), ["Keep the current draft", 3, 8, "backward"]);
  await page.keyboard.press("Control+Alt+Shift+a");
  await page.locator(".approval").getByText("/First.txt", { exact: true }).waitFor();
  await page.keyboard.press("Control+Alt+Shift+a");
  assert.ok(await page.locator(".approval").evaluate(node => node === document.activeElement));
  assert.deepEqual(commands.filter(command => ["decide", "stop", "steer", "askQueued"].includes(command.kind)), []);
  assert.deepEqual(await page.evaluate(() => window.navigationSaves), []);
  await desktop.close(true);
});

test("Next approval is discoverable in Actions and shortcut help at both themes and widths", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await interceptSaves(page);
  await chooseModel(page);
  fixture.requestCommands({ path: "/review.txt" });
  await page.locator("#prompt").fill("Review the selected file");
  await page.locator("#send").click();
  await page.locator(".approval").getByText("/review.txt", { exact: true }).waitFor();
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  const help = page.getByRole("dialog", { name: "Keyboard Shortcuts", exact: true });
  for (const theme of ["light", "dark"]) {
    await page.keyboard.press("Control+,");
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    await settings.getByRole("button", { name: "Appearance", exact: true }).click();
    await settings.getByRole("combobox", { name: "Appearance" }).selectOption(theme);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.keyboard.press("Control+Shift+p");
      await palette.getByRole("combobox", { name: "Search commands" }).fill("Next approval");
      const entry = palette.getByRole("group", { name: "Navigation", exact: true }).getByRole("option");
      assert.match(await entry.textContent(), /Next approval: Review the selected file/);
      assert.equal(await entry.locator("kbd").textContent(), "Ctrl+Alt+Shift+A");
      assert.ok(await palette.evaluate(node => node.scrollWidth <= node.clientWidth));
      await capture(page, `approval-action-${theme}-${width}`);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+/");
      await help.getByRole("searchbox", { name: "Search shortcuts", exact: true }).fill("approval");
      assert.deepEqual(await help.locator("dt:visible").allTextContents(), ["Review approval", "Next approval"]);
      assert.deepEqual(await help.locator("dd:visible").allTextContents(), ["Ctrl+Alt+A", "Ctrl+Alt+Shift+A"]);
      assert.ok(await help.evaluate(node => node.scrollWidth <= node.clientWidth));
      await capture(page, `approval-help-${theme}-${width}`);
      await page.keyboard.press("Escape");
    }
  }
  assert.deepEqual(await page.evaluate(() => window.navigationSaves), []);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
