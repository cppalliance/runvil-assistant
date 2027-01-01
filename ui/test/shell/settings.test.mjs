import assert from "node:assert/strict";
import { mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 50000 };

async function openSettings(page) {
  await page.evaluate(() => {
    window.settingsKey = null;
    const record = event => {
      if (event.code !== "Comma") return;
      window.settingsKey = event;
      window.removeEventListener("keydown", record, true);
    };
    window.addEventListener("keydown", record, true);
  });
  await page.keyboard.press("Control+Comma");
  const state = await page.evaluate(() => {
    const event = window.settingsKey;
    delete window.settingsKey;
    return { open: document.querySelector("#settings").open, starting: document.body.dataset.starting,
      active: document.activeElement?.id,
      overlays: Array.from(document.querySelectorAll("dialog[open], :popover-open"), node => node.id),
      key: event && { key: event.key, code: event.code, ctrl: event.ctrlKey, prevented: event.defaultPrevented } };
  });
  assert.equal(state.open, true, JSON.stringify(state));
}

test("Settings sections preserve focus, remember only this window session, and fit both themes at narrow sizes", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.waitForFunction(() => !document.body.hasAttribute("data-starting"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Keep my settings selection");
  await prompt.click();
  await prompt.evaluate(node => { node.setSelectionRange(5, 12, "backward"); });
  await openSettings(page);
  const panel = page.getByRole("dialog", { name: "Settings", exact: true });
  const close = panel.getByRole("button", { name: "Close settings", exact: true });
  const general = panel.getByRole("button", { name: "General", exact: true });
  const appearance = panel.getByRole("button", { name: "Appearance", exact: true });
  const theme = panel.getByRole("combobox", { name: "Appearance" });
  const focused = control => control.evaluate(node => document.activeElement === node);
  const selected = async section => {
    assert.equal(await general.getAttribute("aria-current"), section === "General" ? "page" : null);
    assert.equal(await appearance.getAttribute("aria-current"), section === "Appearance" ? "page" : null);
    assert.equal(await panel.locator("#settings-general").isVisible(), section === "General");
    assert.equal(await panel.locator("#settings-appearance").isVisible(), section === "Appearance");
    assert.equal(await panel.getByRole("combobox").count(), section === "General" ? 2 : 1);
  };
  await selected("General");
  assert.equal(await focused(close), true);
  await page.keyboard.press("Tab"); assert.equal(await focused(general), true);
  await page.keyboard.press("Tab"); assert.equal(await focused(appearance), true);
  await page.keyboard.press("Space"); await selected("Appearance");
  await page.keyboard.press("Tab"); assert.equal(await focused(theme), true);
  await page.keyboard.press("Shift+Tab"); assert.equal(await focused(appearance), true);
  await page.keyboard.press("Shift+Tab"); assert.equal(await focused(general), true);
  await page.keyboard.press("Enter"); await selected("General");
  await appearance.click();
  await panel.evaluate(node => {
    window.settingsClosed = false;
    node.addEventListener("close", () => { window.settingsClosed = true; }, { once: true });
  });
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await page.waitForFunction(() => window.settingsClosed);
  await page.evaluate(() => { delete window.settingsClosed; });
  assert.deepEqual(await prompt.evaluate(node => [node.value, document.activeElement === node,
    node.selectionStart, node.selectionEnd, node.selectionDirection]), ["Keep my settings selection", true, 5, 12, "backward"]);
  await page.keyboard.press("Control+Comma");
  await selected("Appearance");
  assert.equal(await focused(close), true);

  const fits = async () => {
    const bounds = await panel.evaluate(node => {
      const rect = node.getBoundingClientRect();
      const content = node.querySelector(".settings-content");
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: innerWidth, height: innerHeight,
        overflow: node.scrollWidth - node.clientWidth, contentOverflow: content.scrollWidth - content.clientWidth };
    });
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height + 1, JSON.stringify(bounds));
    assert.ok(bounds.overflow <= 1 && bounds.contentOverflow <= 1, "Settings content needs no horizontal scrolling");
    const box = await close.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= bounds.height, "Close stays in the viewport");
  };
  const capture = async name => {
    if (!process.env.ASSISTANT_SCREENSHOT) return;
    const protocol = await page.context().newCDPSession(page);
    try {
      const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), Buffer.from(data, "base64"));
    } finally { await protocol.detach(); }
  };
  for (const color of ["light", "dark"]) {
    await appearance.click(); await theme.selectOption(color);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 760 });
      for (const section of ["General", "Appearance"]) {
        await panel.getByRole("button", { name: section, exact: true }).click();
        await selected(section); await fits();
        const navBox = await panel.getByRole("navigation", { name: "Settings sections" }).boundingBox();
        const contentBox = await panel.locator(".settings-content").boundingBox();
        assert.ok(navBox && contentBox);
        assert.ok(width === 1121 ? contentBox.x >= navBox.x + navBox.width : contentBox.y >= navBox.y + navBox.height,
          "Section navigation sits beside wide content and above narrow content");
        await capture(`settings-${color}-${width}-${section.toLowerCase()}`);
      }
    }
  }
  await page.setViewportSize({ width: 780, height: 720 });
  const baseline = await page.evaluate(() => devicePixelRatio);
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await page.waitForFunction(({ baseline, percent }) => Math.abs(devicePixelRatio / baseline - percent / 100) < 0.015, { baseline, percent });
  }
  await general.click(); await fits();
  await panel.getByRole("combobox", { name: "Taskbar attention" }).focus();
  await fits();
  await capture("settings-narrow-200");
  await page.keyboard.press("Control+0");
  await page.waitForFunction(baseline => Math.abs(devicePixelRatio / baseline - 1) < 0.015, baseline);
  await page.setViewportSize({ width: 390, height: 360 });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await fits();
  const content = panel.locator(".settings-content");
  const scroll = await content.evaluate(node => {
    node.scrollTop = node.scrollHeight;
    return { top: node.scrollTop, maximum: node.scrollHeight - node.clientHeight };
  });
  assert.ok(scroll.maximum > 0 && scroll.top > 0, "Short Settings scrolls its content while Close stays fixed");
  const attention = panel.getByRole("combobox", { name: "Taskbar attention" });
  await close.focus();
  await attention.focus();
  await capture("settings-narrow-forced-colors");
  const attentionBox = await attention.boundingBox(), contentBox = await content.boundingBox();
  assert.ok(attentionBox && contentBox && attentionBox.y >= contentBox.y - 1
    && attentionBox.y + attentionBox.height <= contentBox.y + contentBox.height + 1,
  "Keyboard focus reveals the lower preference inside the scrolling content: " + JSON.stringify({ attentionBox, contentBox }));
  await fits();
  assert.equal(await general.evaluate(node => getComputedStyle(node).outlineStyle), "solid");
  await appearance.click(); await selected("Appearance"); await fits();
  await close.click();
  assert.equal(await focused(prompt), true);
  assert.equal(fixture.exchanges.length, 0);
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  await page.keyboard.press("Control+Comma");
  await selected("General");
  await page.keyboard.press("Escape");
  await desktop.close(true);
});

test("Settings preserves the draft, follows System appearance and restores send keys after restart", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const prompt = page.getByRole("textbox", { name: "Message" });
  await chooseModel(page);
  await prompt.fill("Keep my draft");
  await prompt.evaluate(node => { node.setSelectionRange(5, 7); });
  await page.keyboard.press("Control+Comma");
  const panel = page.getByRole("dialog", { name: "Settings", exact: true });
  await panel.waitFor();
  await panel.getByRole("button", { name: "General", exact: true }).click();
  const attention = panel.getByRole("combobox", { name: "Taskbar attention" });
  assert.equal(await attention.inputValue(), "all");
  assert.deepEqual(await attention.locator("option").allTextContents(), ["Approvals and completions", "Approvals only", "Off"]);
  assert.match(await panel.locator("#taskbar-attention-help").textContent(), /does not repeat events already observed/);
  await attention.selectOption("approvals");
  await panel.getByRole("combobox", { name: "Send message with" }).selectOption("ctrlEnter");
  await panel.getByRole("button", { name: "Appearance", exact: true }).click();
  const appearance = panel.getByRole("combobox", { name: "Appearance" });
  await appearance.selectOption("light");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  await appearance.selectOption("dark");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await appearance.selectOption("system");
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Keep my draft");
  assert.deepEqual(await prompt.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, 5, 7]);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
  const saved = JSON.parse(await readFile(join(profile, "state", "drafts.json"), "utf8"));
  assert.equal(saved.appearance.theme, "system");
  assert.equal(saved.appearance.sendKey, "ctrlEnter");
  assert.equal(saved.appearance.taskbarAttention, "approvals");

  const reopened = await launch();
  const next = reopened.page;
  const editor = next.getByRole("textbox", { name: "Message" });
  assert.equal(await editor.inputValue(), "Keep my draft");
  await next.getByRole("button", { name: "File", exact: true }).click();
  await next.getByRole("menuitem", { name: "Settings…", exact: true }).click();
  const settings = next.getByRole("dialog", { name: "Settings", exact: true });
  await settings.getByRole("button", { name: "General", exact: true }).click();
  assert.equal(await settings.getByRole("combobox", { name: "Send message with" }).inputValue(), "ctrlEnter");
  assert.equal(await settings.getByRole("combobox", { name: "Taskbar attention" }).inputValue(), "approvals");
  await settings.getByRole("button", { name: "Appearance", exact: true }).click();
  assert.equal(await settings.getByRole("combobox", { name: "Appearance" }).inputValue(), "system");
  await settings.getByRole("button", { name: "Close settings" }).click();
  await editor.fill("First line");
  await editor.press("End");
  await editor.press("Enter");
  await editor.press("Shift+Enter");
  assert.equal(await editor.inputValue(), "First line\n\n");
  assert.equal(fixture.exchanges.length, 0);
  await editor.press("Control+Enter");
  await next.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  await editor.fill("Queued after this reply");
  await editor.press("Control+Enter");
  await next.getByRole("region", { name: "Queued messages" }).getByText("Queued after this reply", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  fixture.finish(" first");
  await next.locator("article").nth(1).locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  fixture.finish(" queued");
  await next.locator("article").last().locator(".answer-actions").waitFor();
  await next.keyboard.press("Control+Comma");
  await settings.getByRole("button", { name: "General", exact: true }).click();
  await settings.getByRole("combobox", { name: "Send message with" }).selectOption("enter");
  await settings.getByRole("button", { name: "Close settings" }).click();
  await editor.fill("Enter sends again");
  await editor.press("Enter");
  await next.locator("article").last().locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  fixture.finish(" sent");
  await next.locator("article").last().locator(".answer-actions").waitFor();
  await reopened.close(true);
});

test("a Settings save failure keeps the applied choices and draft available for an explicit retry", options, async t => {
  const { profile, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let hold = false, retrying = false;
  const heldLatest = Promise.withResolvers(), retried = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "remember") {
        if (hold) {
          if (command.drafts.appearance.taskbarAttention === "off") heldLatest.resolve(command);
          return;
        }
        if (retrying) retried.resolve(command);
      }
      server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Keep this text through a failed settings save");
  const path = join(profile, "state", "drafts.json");
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await readFile(path, "utf8").catch(() => "")).includes("Keep this text")) break;
    await delay(50);
  }
  const before = await readFile(path, "utf8");
  assert.match(before, /Keep this text/);
  await rename(path, path + ".before");
  await mkdir(path);
  await prompt.click();
  await page.keyboard.press("Control+Comma");
  const panel = page.getByRole("dialog", { name: "Settings", exact: true });
  await panel.getByRole("button", { name: "General", exact: true }).click();
  await panel.getByRole("combobox", { name: "Send message with" }).selectOption("ctrlEnter");
  const status = panel.getByRole("status");
  await status.getByText(/choices apply in this window but are not saved/).waitFor();
  // Hold later edits so the coalescing writer cannot save them after repair,
  // before the explicit Retry gesture sends the latest choices.
  hold = true;
  await panel.getByRole("button", { name: "Appearance", exact: true }).click();
  await panel.getByRole("combobox", { name: "Appearance" }).selectOption("light");
  await panel.getByRole("button", { name: "General", exact: true }).click();
  await panel.getByRole("combobox", { name: "Taskbar attention" }).selectOption("approvals");
  await panel.getByRole("combobox", { name: "Taskbar attention" }).selectOption("off");
  const latest = await heldLatest.promise;
  assert.equal(await panel.getByRole("combobox", { name: "Taskbar attention" }).inputValue(), "off");
  assert.equal(await prompt.inputValue(), "Keep this text through a failed settings save");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  assert.equal(await readFile(path + ".before", "utf8"), before);
  await panel.getByRole("button", { name: "Appearance", exact: true }).click();
  assert.equal(await status.isVisible(), true, "Save failures remain visible in either section");
  const retry = panel.getByRole("button", { name: "Retry saving" });
  await retry.scrollIntoViewIfNeeded();
  assert.equal(await retry.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === node;
  }), true, "Retry remains reachable after switching sections");
  await rmdir(path);
  await rename(path + ".before", path);
  hold = false;
  retrying = true;
  await retry.click();
  assert.deepEqual(await retried.promise, latest, "Explicit Retry sends the latest held choices");
  await status.waitFor({ state: "hidden" });
  const saved = JSON.parse(await readFile(path, "utf8"));
  assert.equal(saved.appearance.theme, "light");
  assert.equal(saved.appearance.sendKey, "ctrlEnter");
  assert.equal(saved.appearance.taskbarAttention, "off", "retry saves the latest local choice");
  await panel.getByRole("button", { name: "Close settings" }).click();
  await desktop.close(true);
  const reopened = await launch();
  assert.equal(await reopened.page.locator("#prompt").inputValue(), "Keep this text through a failed settings save");
  await reopened.page.locator("#prompt").click();
  await reopened.page.keyboard.press("Control+Comma");
  const restored = reopened.page.getByRole("dialog", { name: "Settings", exact: true });
  await restored.getByRole("button", { name: "General", exact: true }).click();
  assert.equal(await reopened.page.locator("#send-key").inputValue(), "ctrlEnter");
  assert.equal(await reopened.page.locator("#taskbar-attention").inputValue(), "off");
  await restored.getByRole("button", { name: "Appearance", exact: true }).click();
  assert.equal(await reopened.page.locator("#settings-theme").inputValue(), "light");
  await reopened.page.keyboard.press("Escape");
  await reopened.close(true);
});

test("disconnected taskbar choices stay local until reconnect saves the latest choice and draft", options, async t => {
  const { profile, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  let client, server, blocked = false;
  await page.routeWebSocket("**/socket", connection => {
    if (blocked) return connection.close();
    client = connection;
    server = connection.connectToServer();
    const peer = server;
    connection.onMessage(frame => { commands.push(JSON.parse(frame)); peer.send(frame); });
    peer.onMessage(frame => connection.send(frame));
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  const prompt = page.locator("#prompt"), panel = page.getByRole("dialog", { name: "Settings", exact: true });
  await prompt.fill("A draft before disconnect");
  await page.keyboard.press("Control+Comma");
  await panel.getByRole("button", { name: "General", exact: true }).click();
  await panel.getByRole("combobox", { name: "Taskbar attention" }).selectOption("approvals");
  const path = join(profile, "state", "drafts.json");
  let before;
  for (let attempt = 0; attempt < 100; attempt++) {
    before = JSON.parse(await readFile(path, "utf8").catch(error => {
      if (error.code === "ENOENT") return "null";
      throw error;
    }));
    if (before?.appearance.taskbarAttention === "approvals") break;
    await delay(50);
  }
  assert.equal(before?.appearance.taskbarAttention, "approvals");
  blocked = true;
  await Promise.all([client.close(), server.close()]);
  const status = panel.getByRole("status");
  await status.getByText(/Reconnect to save settings/).waitFor();
  const sent = commands.length;
  const attention = panel.getByRole("combobox", { name: "Taskbar attention" });
  await attention.selectOption("off");
  await attention.selectOption("all");
  assert.equal(await attention.inputValue(), "all");
  await panel.getByRole("button", { name: "Retry saving" }).click();
  assert.equal(commands.length, sent, "offline Retry cannot send the stale or current snapshot");
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), before);
  await panel.getByRole("button", { name: "Close settings" }).click();
  await prompt.fill("A draft edited while disconnected");
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "Disconnected");
  blocked = false;
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  await page.keyboard.press("Control+Comma");
  await panel.getByRole("button", { name: "General", exact: true }).click();
  assert.equal(await attention.inputValue(), "all");
  assert.equal(await prompt.inputValue(), "A draft edited while disconnected");
  await status.waitFor({ state: "hidden" });
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "setReadState"].includes(command.kind)).length, 0);
  await panel.getByRole("button", { name: "Close settings" }).click();
  await desktop.close(true);
  const saved = JSON.parse(await readFile(path, "utf8"));
  assert.equal(saved.appearance.taskbarAttention, "all");
  assert.equal(saved.items[0].text, "A draft edited while disconnected");
  const reopened = await launch();
  await reopened.page.waitForFunction(() => !document.body.hasAttribute("data-starting"));
  await reopened.page.locator("#prompt").click();
  await openSettings(reopened.page);
  await reopened.page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "General", exact: true }).click();
  assert.equal(await reopened.page.locator("#taskbar-attention").inputValue(), "all");
  assert.equal(await reopened.page.locator("#prompt").inputValue(), "A draft edited while disconnected");
  await reopened.page.keyboard.press("Escape");
  await reopened.close(true);
});
