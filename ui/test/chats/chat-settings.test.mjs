import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("completed chat names and pins survive restart and Archive without replacing original labels or dispatching work", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), page = desktop.page;
  const row = name => page.locator("nav .chat").filter({ hasText: name });
  const pinned = () => page.getByRole("list", { name: "Pinned chats" });
  async function send(text, ending, count) {
    await page.locator("#prompt").fill(text);
    await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(ending);
    await page.locator(".answer-actions").nth(count - 1).waitFor();
  }
  await chooseModel(page);
  await send("Original named conversation", " named answer", 1);
  await row("Original named conversation").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const title = page.getByRole("textbox", { name: "Chat title" });
  await title.fill("Build notes");
  await title.press("Enter");
  await row("Build notes").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await pinned().getByText("Build notes", { exact: true }).waitFor();

  await page.locator("#create").click();
  await chooseModel(page);
  await send("Default label comes from the first prompt", " first answer", 1);
  await send("A later submitted prompt must not rename this chat", " later answer", 2);
  await page.locator("#prompt").fill("An unsent follow-up must not become the title");
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);

  desktop = await launch(); page = desktop.page;
  await pinned().getByText("Build notes", { exact: true }).waitFor();
  await row("Default label comes from the first prompt").waitFor();
  assert.equal(await row("A later submitted prompt").count(), 0);
  assert.equal(await row("An unsent follow-up").count(), 0);
  assert.equal(await page.locator("nav .chat").count(), 2);
  await row("Build notes").click();
  await page.locator(".answer").getByText("Hello named answer", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3, "restoring labels and pins never runs a model");

  await row("Build notes").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await row("Build notes").waitFor({ state: "detached" });
  await desktop.close(true);

  desktop = await launch(); page = desktop.page;
  await row("Default label comes from the first prompt").waitFor();
  assert.equal(await row("Build notes").count(), 0);
  await page.getByRole("button", { name: "Archived chats", exact: true }).click();
  const archived = page.getByRole("dialog", { name: "Archived chats", exact: true });
  await archived.getByRole("button").filter({ hasText: "Build notes" }).click();
  await archived.waitFor({ state: "hidden" });
  await pinned().getByText("Build notes", { exact: true }).waitFor();
  await page.locator(".answer").getByText("Hello named answer", { exact: true }).waitFor();
  assert.equal(await page.locator("nav .chat").count(), 2);
  assert.equal(fixture.exchanges.length, 3, "Archive and restore only change presentation metadata");
  await desktop.close(true);
});
