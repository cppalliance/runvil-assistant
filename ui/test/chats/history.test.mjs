import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("restart discovers completed and interrupted chats without repeating tools or restoring approvals", {
  skip: process.platform !== "win32", timeout: 70000,
}, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch();
  let { page } = desktop;
  await chooseModel(page);
  fixture.requestCommands({ path: "/note.txt" });
  await page.locator("#prompt").fill("Remember this completed exchange");
  await page.locator("#source").setInputFiles({
    name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("ephemeral attachment marker"),
  });
  await page.locator("#selected").getByText("note.txt").waitFor();
  await page.locator("#prompt").press("Enter");
  await page.getByRole("button", { name: "Allow once", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" completed history");
  await page.locator(".answer-actions").waitFor();
  await page.locator("#create").click();
  await chooseModel(page);
  fixture.requestCommands({ path: "/note.txt" });
  await page.locator("#prompt").fill("Interrupted approval");
  await page.locator("#prompt").press("Enter");
  await page.getByRole("button", { name: "Allow once", exact: true }).waitFor();
  const beforeRestart = fixture.exchanges.length;
  await launch({ expectFailure: true });
  await desktop.crash();

  desktop = await launch();
  ({ page } = desktop);
  assert.equal(fixture.exchanges.length, beforeRestart);
  assert.equal(await page.locator("nav .chat").count(), 2);
  await page.locator("nav .chat").filter({ hasText: "Interrupted approval" }).click();
  await page.getByText(/^Interrupted when the application stopped\./).waitFor();
  assert.equal(await page.getByRole("button", { name: "Allow once", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Disable approvals until restart", exact: true }).count(), 0);
  await page.locator("nav .chat").filter({ hasText: "Remember this completed exchange" }).click();
  await page.locator(".answer").getByText("Hello completed history", { exact: true }).waitFor();
  assert.equal(await page.locator(".answer-actions").count(), 1);
  assert.ok(await page.locator("#selected").isHidden());
  await page.locator("#prompt").fill("Continue this conversation");
  await page.locator("#prompt").press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const continued = JSON.stringify(fixture.exchanges.at(-1).messages);
  assert.ok(continued.includes("Remember this completed exchange"));
  assert.ok(continued.includes("Hello completed history"));
  fixture.finish(" after restart");
  await page.locator(".answer-actions").nth(1).waitFor();
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  assert.equal(await page.locator(".answer-actions").count(), 2);
  assert.equal(fixture.exchanges.length, beforeRestart + 1);
  await desktop.close(true);
});

test("reload discovers a live approval without browser recovery keys and never submits it again", {
  skip: process.platform !== "win32", timeout: 35000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  fixture.requestCommands({ target_directory: "/" });
  await page.locator("#prompt").fill("Discover this live turn");
  await page.locator("#prompt").press("Enter");
  await page.getByRole("button", { name: "Allow once", exact: true }).waitFor();
  await page.evaluate(() => { sessionStorage.clear(); });
  await page.reload();
  // No selected-chat marker remains, so its approval first appears as
  // background activity in the sidebar and connection status.
  await page.locator("nav .chat.waiting").filter({ hasText: "Discover this live turn" }).click();
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  fixture.finish(" discovered without reexecution");
  await page.locator(".answer-actions").waitFor();
  assert.equal(await page.locator(".question").count(), 1);
  await desktop.close(true);
});
