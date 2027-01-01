import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "../desktop.mjs";

test("Ctrl+Shift+Delete in a chat menu confirms that menu's chat and preserves other activity", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const deletions = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "delete") deletions.push(command);
      server.send(frame);
    });
    server.onMessage(frame => client.send(frame));
  });
  await page.reload();
  const prompt = page.locator("#prompt"), dialog = page.locator("#delete-chat");
  const row = title => page.getByRole("button", { name: title, exact: true });
  await prompt.fill("Menu target"); await prompt.press("Control+n");
  await prompt.fill("Keep active draft");
  await row("Menu target").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Chat options", exact: true });
  await menu.getByRole("menuitem", { name: "Rename", exact: true }).waitFor();
  for (const extra of [{ repeat: true }, { isComposing: true }, { altKey: true }, { metaKey: true }, { shiftKey: false }]) {
    await menu.dispatchEvent("keydown", { key: "Delete", code: "Delete", ctrlKey: true, shiftKey: true, ...extra });
    assert.equal(await dialog.isVisible(), false);
  }
  await page.keyboard.press("Control+Shift+Delete");
  await dialog.waitFor();
  assert.match(await dialog.textContent(), /Menu target/);
  assert.equal(deletions.length, 0, "The menu chord only opens confirmation");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await prompt.inputValue(), "Keep active draft");
  await row("Menu target").click({ button: "right" });
  await page.keyboard.press("Control+Shift+Delete");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await row("Menu target").waitFor({ state: "detached" });
  assert.equal(deletions.length, 1);
  assert.equal(await row("Keep active draft").getAttribute("aria-current"), "page");
  assert.equal(await prompt.inputValue(), "Keep active draft");
  await desktop.close(true);
});
