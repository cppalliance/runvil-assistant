import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const effects = commands => commands.filter(command => [
  "ask", "askQueued", "decide", "stop", "steer", "setArchive", "setReadState",
].includes(command.kind));
const range = node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection];
async function complete(page, fixture, title) {
  await chooseModel(page); await page.locator("#prompt").fill(title); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" scope-needle completed reply");
  await page.locator(".answer-actions").last().waitFor();
}

test("Actions and Chats share exact query, caret and original draft through buttons, shortcuts, IME and held Enter", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await complete(page, fixture, "Scope target");
  await page.locator("#create").click();
  const prompt = page.locator("#prompt"), actions = page.locator("#command-palette"), chats = page.locator("#chat-search");
  const actionQuery = page.locator("#command-query"), chatQuery = page.locator("#query");
  const scopes = () => page.getByRole("tablist", { name: "Search scope", exact: true });
  await prompt.fill("Original unsent draft"); await prompt.evaluate(node => node.setSelectionRange(2, 9, "backward"));
  const draft = await prompt.evaluate(range), baseline = effects(commands).length;
  await prompt.press("Control+Shift+p"); await actions.waitFor();
  assert.equal(await scopes(actions).getByRole("tab").count(), 2);
  assert.equal(await scopes(actions).getByRole("tab", { name: "Actions", exact: true }).getAttribute("aria-selected"), "true");
  await actionQuery.fill("  scope-needle  "); await actionQuery.evaluate(node => node.setSelectionRange(3, 10, "backward"));
  const query = await actionQuery.evaluate(range);
  await actionQuery.press("Control+Shift+p"); assert.deepEqual(await actionQuery.evaluate(range), query);
  await actionQuery.evaluate(node => node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
  await scopes(actions).getByRole("tab", { name: "Chats", exact: true }).evaluate(node => node.click());
  await actionQuery.press("Control+k"); await page.keyboard.press("Escape");
  assert.equal(await actions.isVisible(), true); assert.equal(await chats.isVisible(), false);
  await actionQuery.evaluate(node => node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await scopes(actions).getByRole("tab", { name: "Chats", exact: true }).click(); await chats.waitFor();
  assert.deepEqual(await chatQuery.evaluate(range), query);
  assert.equal(await chatQuery.evaluate(node => document.activeElement === node), true);
  assert.equal(await scopes(chats).getByRole("tab", { name: "Chats", exact: true }).getAttribute("aria-selected"), "true");
  await page.locator("#search-project").selectOption("null");
  await chats.getByRole("button", { name: "Show preview", exact: true }).click();
  await chats.getByRole("region", { name: "Matching turn preview" }).waitFor();
  await page.keyboard.press("Control+Shift+p"); await actions.waitFor();
  assert.deepEqual(await actionQuery.evaluate(range), query);
  await scopes(actions).getByRole("tab", { name: "Chats", exact: true }).focus();
  await page.keyboard.down("Enter"); await chats.waitFor(); await page.keyboard.down("Enter");
  assert.equal(await chats.isVisible(), true);
  assert.equal(await page.locator("#search-project").inputValue(), "null");
  assert.equal(await chats.getByRole("region", { name: "Matching turn preview" }).isVisible(), false);
  assert.equal(await chats.getByRole("button", { name: /^Return to / }).count(), 0);
  assert.equal(effects(commands).length, baseline); assert.equal(await prompt.inputValue(), draft[0]);
  await page.keyboard.up("Enter");
  await page.setViewportSize({ width: 390, height: 760 });
  assert.equal(await chats.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await chatQuery.fill("");
  for (const theme of ["light", "dark"]) for (const width of [390, 1121]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.setViewportSize({ width, height: 760 });
    for (const [scope, dialog, input] of [["actions", actions, actionQuery], ["chats", chats, chatQuery]]) {
      await page.keyboard.press(scope === "actions" ? "Control+Shift+p" : "Control+k");
      await dialog.waitFor();
      assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      assert.equal(await scopes(dialog).evaluate(node => {
        const rect = node.getBoundingClientRect(), parent = node.closest("dialog").getBoundingClientRect();
        return rect.top >= parent.top && rect.bottom <= parent.bottom;
      }), true, "Scope controls remain inside the visible modal at each width");
      if (process.env.ASSISTANT_SCREENSHOT) {
        await mkdir(process.env.ASSISTANT_SCREENSHOT, { recursive: true });
        await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `search-scopes-${scope}-${theme}-${width}.png`), scale: "css" });
      }
      assert.equal(await input.evaluate(node => document.activeElement === node), true);
    }
  }
  await page.keyboard.press("Control+Shift+p"); await actions.waitFor();
  const activeTab = scopes().getByRole("tab", { name: "Actions", exact: true });
  await activeTab.focus();
  await page.keyboard.press("ArrowRight");
  const chatTab = scopes().getByRole("tab", { name: "Chats", exact: true });
  assert.equal(await chatTab.evaluate(node => node === document.activeElement), true);
  assert.equal(await page.locator("dialog[open]").count(), 1);
  assert.equal(await actions.evaluate(node => node.hidden && node.inert), true);
  await page.keyboard.press("Home");
  assert.equal(await activeTab.evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("Tab");
  assert.equal(await actionQuery.evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("Escape"); await actions.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement === document.querySelector("#prompt"));
  assert.deepEqual(await prompt.evaluate(range), draft);
  await prompt.press("Control+Shift+p"); await actions.waitFor(); assert.equal(await actionQuery.inputValue(), "");
  await actionQuery.fill("Scope target"); await actionQuery.press("Control+k"); await chats.waitFor();
  assert.equal(await page.locator("#search-project").inputValue(), "");
  await chatQuery.press("Enter"); await chats.waitFor({ state: "hidden" });
  await page.locator('nav .chat[aria-current="page"]').filter({ hasText: "Scope target" }).waitFor();
  await prompt.press("Control+k"); await chats.waitFor();
  await chats.getByRole("button", { name: "Return to Original unsent draft", exact: true }).click();
  await chats.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Original unsent draft");
  assert.deepEqual(await prompt.evaluate(range), draft);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});

test("archive restore failure after scoped selection keeps existing recovery and a new search starts empty without Return", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  let restores = 0;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "setArchive" && !command.archived) {
        restores++;
        client.send(JSON.stringify({ kind: "archiveResult", thread: command.thread, archived: false,
          error: "Restore is temporarily unavailable. Try again." }));
      } else server.send(frame);
    });
  });
  await page.reload(); await complete(page, fixture, "Archived scope target");
  const row = page.locator("nav .chat").filter({ hasText: "Archived scope target" });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await row.waitFor({ state: "detached" });
  await page.getByText(/Archived.*Archived scope target/).waitFor();
  await page.locator("#create").click();
  const prompt = page.locator("#prompt"), actions = page.locator("#command-palette"), chats = page.locator("#chat-search");
  await prompt.fill("Recovery draft"); await prompt.press("Control+Shift+p");
  await page.locator("#command-query").fill("Archived scope target");
  await page.locator("#command-query").press("Control+k"); await chats.waitFor();
  assert.equal(restores, 0);
  await page.locator("#query").press("Enter"); await chats.waitFor({ state: "hidden" });
  const recovery = page.getByRole("dialog", { name: "Archived chats", exact: true });
  await recovery.getByText("Restore is temporarily unavailable. Try again.", { exact: true }).waitFor();
  assert.equal(restores, 1); assert.equal(await prompt.inputValue(), "Recovery draft");
  await page.keyboard.press("Control+Shift+p"); await page.keyboard.press("Control+k");
  assert.equal(await recovery.isVisible(), true); assert.equal(await actions.isVisible(), false); assert.equal(await chats.isVisible(), false);
  await recovery.getByRole("button", { name: "Close", exact: true }).click();
  await prompt.press("Control+Shift+p"); await actions.waitFor();
  assert.equal(await page.locator("#command-query").inputValue(), "");
  await page.locator("#command-query").press("Control+k"); await chats.waitFor();
  assert.equal(await page.locator("#query").inputValue(), "");
  assert.equal(await chats.getByRole("button", { name: /^Return to / }).count(), 0);
  assert.equal(restores, 1); assert.equal(fixture.exchanges.length, 1);
  await page.keyboard.press("Escape"); await desktop.close(true);
});
