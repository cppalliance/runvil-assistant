import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("sidebar attention stays independent of unread while keyboard quick actions retain their chat", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => client.send(frame));
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt");
  const chat = name => page.getByRole("button", { name, exact: true });
  const row = name => page.locator(".chat-row").filter({ has: chat(name) });
  const focused = locator => locator.evaluate(node => node === document.activeElement);
  await chooseModel(page);
  fixture.fail(400);
  await prompt.fill("Failed request"); await prompt.press("Enter");
  await row("Failed request").locator(".chat-status").getByText("Failed", { exact: true }).waitFor();
  await prompt.press("Control+Shift+u");
  await page.waitForFunction(() => document.querySelector(".chat")?.getAttribute("aria-description") === "Failed · Marked unread");
  await page.locator("#create").click(); await chooseModel(page);
  fixture.requestCommands({ path: "/review.txt" });
  await prompt.fill("Needs review"); await prompt.press("Enter");
  await page.getByRole("button", { name: "Allow once", exact: true }).waitFor();
  await row("Needs review").locator(".chat-status").getByText("Needs approval", { exact: true }).waitFor();
  await chat("Needs review").click();
  assert.equal(commands.filter(command => command.kind === "decide").length, 0);
  await prompt.focus(); await prompt.hover();
  assert.equal(await row("Failed request").locator(".chat-actions").evaluate(node => node.getBoundingClientRect().width), 0);
  assert.equal(await chat("Failed request").evaluate(node => getComputedStyle(node, "::after").width), "6px");
  await chat("Failed request").focus();
  await page.keyboard.press("Tab");
  assert.equal(await focused(row("Failed request").getByRole("button", { name: "Pin chat", exact: true })), true);
  await page.keyboard.press("Enter");
  assert.equal(await focused(chat("Failed request")), true);
  await page.locator("#pinned-chats").getByRole("button", { name: "Failed request", exact: true }).waitFor();
  assert.equal(await chat("Needs review").getAttribute("aria-current"), "page");
  await page.keyboard.press("Tab");
  assert.equal(await focused(row("Failed request").getByRole("button", { name: "Unpin chat", exact: true })), true);
  await page.keyboard.press("Tab");
  assert.equal(await focused(row("Failed request").getByRole("button", { name: "Chat options", exact: true })), true);
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  assert.equal(await focused(row("Failed request").getByRole("button", { name: "Archive chat", exact: true })), true);
  await chat("Needs review").focus();
  const blockedArchive = row("Needs review").getByRole("button", { name: "Archive chat", exact: true });
  assert.equal(await blockedArchive.getAttribute("aria-disabled"), "true");
  await blockedArchive.focus(); await page.keyboard.press("Enter");
  assert.equal(commands.filter(command => command.kind === "setArchive").length, 0);

  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    if (await page.locator("#sidebar").isHidden()) await page.locator("#toggle").click();
    await chat("Needs review").focus();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      assert.equal(await page.locator("#sidebar").evaluate(node => node.scrollWidth <= node.clientWidth), true);
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `sidebar-actions-${theme}-${width}.png`), scale: "css" });
    }
  }
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await chat("Needs review").click({ button: "right" });
  const menu = row("Needs review").getByRole("menu");
  await menu.getByRole("menuitem", { name: "Rename", exact: true }).waitFor();
  const identity = await menu.evaluateHandle(node => node);
  fixture.finish(" finished");
  await page.locator(".answer-actions").last().waitFor();
  assert.equal(await menu.evaluate((node, old) => node === old, identity), true);
  assert.equal(await menu.isVisible(), true);
  assert.equal(commands.filter(command => command.kind === "setArchive").length, 0);
  await page.keyboard.press("Escape");
  await page.reload();
  await row("Failed request").locator(".chat-status").getByText("Failed", { exact: true }).waitFor();
  await chat("Failed request").click();
  await prompt.fill("");
  await chat("Needs review").click();
  await chat("Failed request").focus();
  await row("Failed request").getByRole("button", { name: "Archive chat", exact: true }).click();
  await chat("Failed request").waitFor({ state: "detached" });
  assert.equal(await chat("Needs review").getAttribute("aria-current"), "page");
  await desktop.close(true);
});
