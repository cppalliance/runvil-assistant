import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session, savedState } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));

async function completed(page, event) {
  assert.equal(event.result.kind, "ready");
  const plugin = event.result.plugin;
  await page.waitForFunction(expected => document.querySelector("#plugin-browser-status").textContent === expected,
    plugin.packs.length ? "" : "No packs listed in installed catalog.");
  const detail = page.locator("#plugin-details");
  for (const pack of plugin.packs) {
    assert.ok((await detail.textContent()).includes(pack.name));
    for (const tool of pack.tools) assert.ok((await detail.textContent()).includes(tool.title ?? tool.name));
  }
}

async function socket(page, hold = false) {
  const commands = [], approvals = [], responses = new Map();
  let ready, client, server, next;
  await page.routeWebSocket("**/socket", connection => {
    client = connection; server = connection.connectToServer();
    connection.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (command.kind === "inspectPlugin") {
        const response = Promise.withResolvers();
        responses.set(command.id, response);
        next?.resolve({ command, response: response.promise });
        next = undefined;
      }
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "ready") ready = event;
      if (event.kind === "turn" && event.event.kind === "permission") approvals.push(event);
      if (event.kind === "pluginDetails") {
        responses.get(event.id)?.resolve(event);
        if (hold) return;
      }
      connection.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => !document.querySelector("#browse-plugins").disabled);
  return {
    commands, approvals,
    installed: () => ready.plugins,
    send(event) { client.send(JSON.stringify(event)); },
    drop() { return Promise.all([client.close(), server.close()]); },
    async inspect(action) {
      next = Promise.withResolvers();
      const pending = next.promise;
      await action();
      return pending;
    },
  };
}

test("Installed catalogs load only on selection, retry fresh requests and ignore canceled or mismatched details", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const wire = await socket(page, true);
  const browser = page.getByRole("dialog", { name: "Installed plugins", exact: true });
  const trigger = page.locator("#browse-plugins"), list = browser.locator("#installed-plugin-list");
  const status = browser.locator("#plugin-browser-status");
  const installed = wire.installed();
  assert.ok(installed.length >= 2, "Fixture supplies multiple real installed plugins");
  const [a, b] = installed;
  const chats = await page.locator("nav .chat").count();
  const before = wire.commands.length;
  await trigger.click(); await browser.waitFor();
  assert.equal(wire.commands.filter(command => command.kind === "inspectPlugin").length, 0);
  for (const plugin of installed) {
    await list.getByRole("button", { name: plugin.name, exact: true }).waitFor();
    assert.ok((await list.textContent()).includes(plugin.version));
  }
  const row = plugin => list.getByRole("button", { name: plugin.name, exact: true });
  const first = await wire.inspect(() => row(a).click());
  await status.getByText("Loading plugin details…", { exact: true }).waitFor();
  const old = await first.response;
  const second = await wire.inspect(() => row(b).click());
  assert.ok(wire.commands.some(command => command.kind === "cancelPluginInspection" && command.id === first.command.id));
  const current = await second.response;
  assert.equal(current.result.kind, "ready");
  const wrongName = structuredClone(current);
  wrongName.name = a.name;
  wire.send(wrongName);
  const wrongPayload = structuredClone(current);
  wrongPayload.result.plugin.name = a.name;
  wire.send(wrongPayload);
  wire.send(old);
  assert.equal(await row(b).getAttribute("aria-pressed"), "true");
  await status.getByText("Loading plugin details…", { exact: true }).waitFor();
  wire.send(current);
  await completed(page, current);
  await browser.getByText("Installed catalog tools", { exact: true }).waitFor();
  await browser.getByText("These are installed catalog summaries. Tools available during a turn may differ.", { exact: true }).waitFor();
  const failed = await wire.inspect(() => row(a).click());
  await failed.response;
  wire.send({ kind: "pluginDetails", id: failed.command.id, name: a.name, result: { kind: "failed", error: "unavailable" } });
  const retry = browser.getByRole("button", { name: "Retry", exact: true });
  await retry.waitFor();
  assert.ok(await browser.getByRole("checkbox", { name: "Use for this chat", exact: true }).isEnabled());
  const retried = await wire.inspect(() => retry.click());
  assert.notEqual(retried.command.id, failed.command.id);
  assert.match(retried.command.id, /^[0-9a-f]{8}-[0-9a-f-]{27}$/i);
  const retriedResult = await retried.response;
  wire.send(retriedResult);
  await completed(page, retriedResult);
  const closing = await wire.inspect(() => row(b).click());
  const late = await closing.response;
  await page.keyboard.press("Escape"); await browser.waitFor({ state: "hidden" });
  assert.ok(wire.commands.some(command => command.kind === "cancelPluginInspection" && command.id === closing.command.id));
  assert.ok(await trigger.evaluate(node => document.activeElement === node));
  const count = wire.commands.filter(command => command.kind === "inspectPlugin").length;
  await trigger.click(); await browser.waitFor();
  wire.send(late);
  assert.equal(wire.commands.filter(command => command.kind === "inspectPlugin").length, count);
  assert.equal(await list.locator('[aria-pressed="true"]').count(), 0);
  await browser.getByRole("button", { name: "Close plugins", exact: true }).click();
  assert.equal(await page.locator("nav .chat").count(), chats, "Browsing alone creates no chat");
  assert.equal(await page.locator("#prompt").inputValue(), "");
  assert.deepEqual(wire.commands.slice(before).filter(command => !["inspectPlugin", "cancelPluginInspection"].includes(command.kind)), [],
    "Browsing sends no inference, consent, selection or remote-discovery command");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

test("Plugin browsing preserves unavailable choices, draft Files and approval while explicit selection uses the existing owner", options, async t => {
  const { profile, fixture, launch } = await session(t);
  await mkdir(join(profile, "state"));
  const path = join(profile, "state", "drafts.json");
  await writeFile(path, JSON.stringify(savedState({ selected: 0, items: [
    { text: "Keep plugin draft", model: "openrouter/vendor/fixture", plugins: ["missing-installed-plugin"] },
  ] })));
  const desktop = await launch(), { page } = desktop;
  const wire = await socket(page);
  const browser = page.getByRole("dialog", { name: "Installed plugins", exact: true });
  const trigger = page.locator("#browse-plugins"), prompt = page.locator("#prompt");
  await trigger.click();
  const first = wire.installed()[0];
  const inspect = await wire.inspect(() => browser.locator("#installed-plugin-list").getByRole("button", { name: first.name, exact: true }).click());
  await completed(page, await inspect.response);
  const choice = browser.getByRole("checkbox", { name: "Use for this chat", exact: true });
  assert.equal(await choice.isChecked(), false);
  await choice.check();
  assert.ok(await choice.isChecked());
  await choice.uncheck();
  await page.keyboard.press("Escape");
  await page.reload();
  const saved = JSON.parse(await readFile(path, "utf8"));
  assert.deepEqual(saved.items[0].plugins, ["missing-installed-plugin"]);
  await trigger.click();
  await browser.getByRole("button", { name: "None", exact: true }).click();
  await browser.getByRole("button", { name: "All installed", exact: true }).click();
  await page.keyboard.press("Escape");
  await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Original plugin review snapshot") });
  fixture.requestTools({ name: "Read", args: { path: "/review.txt", offset: 1, limit: 1 } });
  await prompt.fill("Review with original plugins"); await page.locator("#send").click();
  const approval = page.locator(".approval");
  await approval.getByText("/review.txt", { exact: true }).waitFor();
  const identity = structuredClone(wire.approvals.at(-1)), before = consequential(wire.commands).length;
  await prompt.fill("Keep follow-up draft");
  await page.getByRole("button", { name: "Open file review.txt", exact: true }).click();
  const panel = page.locator("#file-viewer");
  await panel.locator("#file-source").getByText("Original plugin review snapshot", { exact: true }).waitFor();
  await trigger.click();
  const pending = await wire.inspect(() => browser.locator("#installed-plugin-list").getByRole("button", { name: first.name, exact: true }).click());
  await completed(page, await pending.response);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "plugin-browser-dark.png"), scale: "css" });
  await page.keyboard.press("Escape");
  assert.equal(await panel.locator("#file-source").textContent(), "Original plugin review snapshot");
  assert.equal(await prompt.inputValue(), "Keep follow-up draft");
  assert.deepEqual(wire.approvals.at(-1), identity);
  assert.equal(consequential(wire.commands).length, before);
  assert.equal(fixture.exchanges.length, 1);
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
  await settings.getByRole("combobox", { name: "Appearance" }).selectOption("light");
  await page.keyboard.press("Escape");
  await trigger.click();
  const light = await wire.inspect(() => browser.locator("#installed-plugin-list").getByRole("button", { name: first.name, exact: true }).click());
  await completed(page, await light.response);
  await page.setViewportSize({ width: 390, height: 760 });
  assert.ok(await browser.evaluate(node => {
    const box = node.getBoundingClientRect();
    return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  }));
  const narrowList = browser.locator("#installed-plugin-list");
  const firstRow = narrowList.getByRole("button", { name: first.name, exact: true });
  await firstRow.scrollIntoViewIfNeeded();
  const listBox = await narrowList.boundingBox(), rowBox = await firstRow.boundingBox();
  assert.ok(listBox && rowBox && listBox.height >= rowBox.height && rowBox.height >= 24,
    "The narrow installed list retains a usable row instead of collapsing above long details");
  assert.ok(rowBox.y >= listBox.y && rowBox.y + rowBox.height <= listBox.y + listBox.height + 1);
  const another = wire.installed().at(-1);
  const changed = await wire.inspect(() => narrowList.getByRole("button", { name: another.name, exact: true }).click());
  await completed(page, await changed.response);
  assert.equal(await browser.locator("#plugin-detail-name").textContent(), another.name);
  const back = await wire.inspect(() => firstRow.click());
  await completed(page, await back.response);
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "plugin-browser-narrow-light.png"), scale: "css" });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1160, height: 829 });
  await trigger.click();
  await wire.drop();
  await browser.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "Keep follow-up draft");
  assert.equal(consequential(wire.commands).length, before);
  await desktop.close(true);
});
