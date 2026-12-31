import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("find a reply completed elsewhere and mark a thread to revisit", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const sidebar = page.getByRole("navigation");
  const editor = page.getByRole("textbox", { name: "Message" });
  const row = sidebar.getByRole("button", { name: "Check this later", exact: true });
  const recents = sidebar.getByRole("button", { name: "Recents", exact: true });
  const badge = sidebar.getByRole("status", { name: "Unread" });
  const current = page.getByRole("button", { name: "Current chat options" });
  const read = page.getByRole("menuitem", { name: "Mark as read" });
  const unread = page.getByRole("menuitem", { name: "Mark as unread" });
  const description = expected => page.waitForFunction(expected => [...document.querySelectorAll("nav .chat")]
    .find(node => node.textContent === "Check this later")?.getAttribute("aria-description") === expected, expected);

  await editor.fill("Check this later");
  await chooseModel(page);
  await editor.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await current.click();
  await page.getByRole("menuitem", { name: "Rename" }).waitFor();
  assert.ok(await unread.isHidden());
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+n");
  await editor.fill("Keep writing");
  await recents.click();
  assert.ok(await badge.isHidden());
  fixture.finish(" in the background");
  await badge.waitFor();
  await recents.click();
  assert.ok(await badge.isHidden());
  assert.equal(await row.getAttribute("aria-description"), "Unread");
  await editor.click();
  assert.deepEqual(await row.evaluate(node => {
    const dot = getComputedStyle(node, "::after");
    return [dot.width, dot.height, dot.backgroundColor];
  }), ["8px", "8px", "rgb(2, 133, 255)"]);

  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  const pinned = sidebar.getByRole("button", { name: "Pinned", exact: true });
  await pinned.click();
  await sidebar.locator("#pinned-group").getByRole("status", { name: "Unread" }).waitFor();
  await pinned.click();
  await row.click({ button: "right" });
  await read.click();
  await description(null);
  assert.equal(await editor.inputValue(), "Keep writing");
  await row.click({ button: "right" });
  await unread.press("u");
  await description("Marked unread");
  await row.click();
  await page.getByText("Hello in the background", { exact: true }).waitFor();
  await description(null);

  await current.click();
  await unread.click();
  await description("Marked unread");
  await editor.fill("Check again");
  await editor.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await description("Marked unread");
  fixture.finish(" while open");
  await page.getByText("Hello while open", { exact: true }).waitFor();
  await description("Marked unread");
  await current.click(); await read.click(); await description(null);

  fixture.requestCommands({ path: "/probe.txt" });
  await editor.fill("Check a command");
  await editor.press("Enter");
  const deny = page.getByRole("button", { name: "Deny", exact: true });
  await deny.waitFor();
  assert.equal(await row.getAttribute("aria-description"), "Permission requested · Read");
  await deny.click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await description(null);
  await page.keyboard.press("Control+n");
  fixture.finish(" after a review");
  await sidebar.locator(".unread").waitFor();
  assert.equal(await row.getAttribute("aria-description"), "Unread");
  assert.equal(await row.getAttribute("aria-keyshortcuts"), null);
  await row.click();
  await page.getByText("Hello after a review", { exact: true }).waitFor();
  await description(null);
  await desktop.close(true);
});
