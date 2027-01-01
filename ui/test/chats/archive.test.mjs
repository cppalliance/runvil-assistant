import assert from "node:assert/strict";
import { mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chooseModel, savedState, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const archived = page => page.getByRole("dialog", { name: "Archived chats", exact: true });
const row = (page, title) => page.locator("nav .chat").filter({ hasText: new RegExp("^" + title + "$") });
async function complete(page, fixture, title) {
  await chooseModel(page);
  await page.locator("#prompt").fill(title);
  await page.locator("#prompt").press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" completed");
  await page.locator(".answer-actions").last().waitFor();
}
async function archive(page, title) {
  await row(page, title).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await row(page, title).waitFor({ state: "detached" });
  await page.locator(".toast").getByText("Archived “" + title + "”.", { exact: true }).waitFor();
}

test("archive parks project and pinned rows, persists membership, and restores only on explicit navigation", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { id: "archive-project", name: "Archive project", path: toNamespacedPath(join(profile, "project")) };
  await mkdir(project.path);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ items: [], selected: null, projects: [project] })));
  let desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const folder = page.getByRole("group", { name: "Archive project", exact: true });
  const create = folder.getByRole("button", { name: "Start new chat in Archive project" });
  for (let i = 1; i <= 6; i++) {
    await create.click();
    await complete(page, fixture, "Archive note " + i);
  }
  const title = "Archive note 6";
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep this follow-up");
  await row(page, title).click({ button: "right" });
  const menuArchive = page.getByRole("menuitem", { name: "Archive", exact: true });
  assert.equal(await menuArchive.getAttribute("aria-disabled"), "true");
  assert.match(await menuArchive.getAttribute("title"), /draft/);
  await menuArchive.focus();
  await menuArchive.press("Enter");
  assert.equal(await row(page, title).count(), 1);
  await page.keyboard.press("Escape");
  await prompt.fill("");
  await archive(page, title);
  assert.equal(await prompt.inputValue(), "");
  assert.equal(await page.locator("#project-name").textContent(), "Archive project");
  assert.equal(await folder.locator(".chat").count(), 5);
  const trigger = folder.getByRole("button", { name: /^(Collapse|Expand) folder Archive project/ });
  await trigger.hover();
  await page.getByRole("dialog", { name: "Project preview" }).getByText("5 chats", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Archived chats", exact: true }).click();
  let panel = archived(page);
  const query = panel.getByRole("searchbox", { name: "Search archived chat titles" });
  await query.fill("missing");
  await panel.getByText("No archived chats match this search.", { exact: true }).waitFor();
  await query.fill("ARCHIVE NOTE 6");
  const restore = panel.getByRole("button", { name: title + " Restore and open", exact: true });
  const id = await restore.getAttribute("data-chat");
  await query.press("Enter");
  assert.equal(await panel.isVisible(), true);
  assert.equal(await row(page, title).count(), 0);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "archive-dark.png"), scale: "css" });
  }
  await query.press("ArrowDown");
  await page.keyboard.press("Enter");
  await panel.waitFor({ state: "hidden" });
  await page.locator(".prompt-text").getByText(title, { exact: true }).waitFor();
  assert.equal(await folder.locator(".chat").count(), 6);
  await row(page, title).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await page.locator("#pinned .chat").getByText(title, { exact: true }).waitFor();
  await archive(page, title);
  await page.getByRole("button", { name: "Archived chats", exact: true }).click();
  await panel.getByRole("button", { name: title + " Restore and open", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  await page.locator("#pinned .chat").getByText(title, { exact: true }).waitFor();
  await create.click();
  await prompt.fill("Preserve my current draft");
  await archive(page, title);
  assert.equal(await prompt.inputValue(), "Preserve my current draft");
  await desktop.close(true);
  assert.ok(JSON.parse(await readFile(join(profile, "state", "drafts.json"), "utf8")).archived_threads.includes(id));
  desktop = await launch(); ({ page } = desktop);
  assert.equal(await row(page, title).count(), 0);
  assert.equal(await page.locator("#prompt").inputValue(), "Preserve my current draft");
  let release;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "archiveResult" && !event.archived && !event.error) release = () => client.send(frame);
      else client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await page.locator("#prompt").click();
  await page.keyboard.press("Control+k");
  await page.locator("#query").fill(title);
  await page.locator("#results [role=option]").getByText(/Archived · Restore and open/).waitFor();
  await page.locator("#query").press("Enter");
  panel = archived(page);
  await panel.getByText("Restoring chat…", { exact: true }).waitFor();
  for (let attempt = 0; !release && attempt < 100; attempt++) await delay(25);
  assert.ok(release, "Real server must confirm restoration before its response is delayed");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await page.locator("#prompt").fill("A newer draft after closing restore");
  release();
  await row(page, title).waitFor({ state: "attached" });
  assert.equal(await page.locator("#prompt").inputValue(), "A newer draft after closing restore");
  assert.ok(await page.locator("#prompt").evaluate(node => document.activeElement === node));
  assert.equal(fixture.exchanges.length, 6);
  await desktop.close(true);
});

test("archive save failures stay visible and retry saving persists the accepted membership", options, async t => {
  const { profile, fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const title = "Archive despite storage failure";
  await complete(page, fixture, title);
  const path = join(profile, "state", "drafts.json");
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await readFile(path, "utf8").catch(() => "")) break;
    await delay(50);
  }
  await rename(path, path + ".before");
  await mkdir(path);
  await archive(page, title);
  await page.getByRole("button", { name: "Archived chats", exact: true }).click();
  const panel = archived(page);
  const warning = panel.getByRole("status").filter({ hasText: /Archive changes may not survive closing/ });
  await warning.waitFor();
  const restore = panel.getByRole("button", { name: title + " Restore and open", exact: true });
  const id = await restore.getAttribute("data-chat");
  await page.setViewportSize({ width: 390, height: 680 });
  const bounds = await panel.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "archive-save-failure-narrow.png"), scale: "css" });
  }
  await rmdir(path);
  await rename(path + ".before", path);
  await panel.getByRole("button", { name: "Retry saving", exact: true }).click();
  await warning.waitFor({ state: "hidden" });
  assert.ok(JSON.parse(await readFile(path, "utf8")).archived_threads.includes(id));
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await desktop.close(true);
  const reopened = await launch();
  assert.equal(await row(reopened.page, title).count(), 0);
  await reopened.page.getByRole("button", { name: "Archived chats", exact: true }).click();
  await archived(reopened.page).getByRole("button", { name: title + " Restore and open", exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  await archived(reopened.page).getByRole("button", { name: "Close", exact: true }).click();
  await reopened.close(true);
});
