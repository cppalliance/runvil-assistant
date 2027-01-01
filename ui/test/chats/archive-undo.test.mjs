import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const row = (page, title) => page.locator("nav .chat").filter({ hasText: new RegExp("^" + title + "$") });
const notice = (page, title) => page.locator(".toast").filter({ hasText: "“" + title + "”" });
async function complete(page, fixture, title) {
  await chooseModel(page); await page.locator("#prompt").fill(title); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" completed"); await page.locator(".answer-actions").last().waitFor();
}

test("Undo waits for the exact archive receipt and restores the pinned row without opening a newer chat", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], receipts = [];
  let hold = true;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (hold && event.kind === "archiveResult") receipts.push(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 });
  await complete(page, fixture, "Undo target");
  await row(page, "Undo target").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await page.locator("#create").click(); await complete(page, fixture, "Keep working here");
  const prompt = page.locator("#prompt"); await prompt.fill("Preserve this newer draft");
  await row(page, "Undo target").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await row(page, "Undo target").waitFor({ state: "detached" });
  const toast = notice(page, "Undo target");
  await toast.getByRole("button", { name: "Undo", exact: true }).click();
  await toast.getByText(/Waiting for archive confirmation/).waitFor();
  assert.deepEqual(commands.filter(command => command.kind === "setArchive").map(command => command.archived), [true]);
  assert.equal(await prompt.inputValue(), "Preserve this newer draft");
  assert.equal(await page.locator("#previous").isDisabled(), true, "Hidden pending rows are excluded from sidebar navigation");
  await page.waitForFunction(() => document.querySelector(".toast")?.textContent.includes("Waiting for archive confirmation"));
  for (let attempt = 0; receipts.length === 0 && attempt < 100; attempt++) await page.waitForTimeout(20);
  assert.equal(receipts.length, 1);
  receipts.shift()();
  await toast.getByText("Restoring “Undo target”…", { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector(".toast")?.textContent.includes("Restoring"));
  for (let attempt = 0; receipts.length === 0 && attempt < 100; attempt++) await page.waitForTimeout(20);
  assert.equal(receipts.length, 1);
  receipts.shift()();
  await page.locator("#pinned-chats").getByRole("button", { name: "Undo target", exact: true }).waitFor();
  await toast.getByText("Restored “Undo target”.", { exact: true }).waitFor();
  assert.equal(await row(page, "Keep working here").getAttribute("aria-current"), "page");
  assert.equal(await prompt.inputValue(), "Preserve this newer draft");
  const writes = commands.filter(command => command.kind === "setArchive");
  assert.deepEqual(writes.map(command => command.archived), [true, false]);
  assert.equal(writes[0].thread, writes[1].thread);

  hold = false;
  await toast.getByRole("button", { name: "Dismiss notification" }).click();
  await row(page, "Undo target").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await notice(page, "Undo target").getByText("Archived “Undo target”.", { exact: true }).waitFor();
  await notice(page, "Undo target").getByRole("button", { name: "View", exact: true }).click();
  await page.locator(".prompt-text").getByText("Undo target", { exact: true }).waitFor();
  assert.equal(await row(page, "Undo target").count(), 0);
  assert.equal(await page.locator("#send").isDisabled(), true);
  assert.equal(commands.filter(command => command.kind === "setArchive").length, 3);
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await notice(page, "Undo target").hover();
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `archive-undo-${theme}-${width}.png`), scale: "css" });
    }
  }
  await notice(page, "Undo target").getByRole("button", { name: "Undo", exact: true }).click();
  await notice(page, "Undo target").getByText("Restored “Undo target”.", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});

test("timeout reconciliation never resends Undo and an explicit retry uses the captured chat", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const writes = [];
  let loseArchiveReply = true, connection;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    connection = { client, server };
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "setArchive") writes.push(command);
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (loseArchiveReply && event.kind === "archiveResult" && event.archived) return;
      client.send(frame);
    });
  });
  await page.reload(); await complete(page, fixture, "Unconfirmed archive");
  await row(page, "Unconfirmed archive").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await notice(page, "Unconfirmed archive").getByRole("button", { name: "Undo", exact: true }).click();
  await notice(page, "Unconfirmed archive").getByText(/Archive change is unconfirmed/).waitFor({ timeout: 10000 });
  assert.equal(writes.length, 1);
  assert.equal(await page.locator("#send").isDisabled(), true);
  loseArchiveReply = false;
  await Promise.all([connection.client.close(), connection.server.close()]);
  await notice(page, "Unconfirmed archive").getByRole("button", { name: "Retry undo", exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  assert.equal(writes.length, 1);
  await notice(page, "Unconfirmed archive").getByRole("button", { name: "Retry undo", exact: true }).click();
  await notice(page, "Unconfirmed archive").getByText("Restored “Unconfirmed archive”.", { exact: true }).waitFor();
  assert.deepEqual(writes.map(command => command.archived), [true, false]);
  assert.equal(writes[0].thread, writes[1].thread);
  await row(page, "Unconfirmed archive").waitFor();
  await desktop.close(true);
});
