import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("bookmark a turn from its preview and find it again after switching chats", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  for (const text of ["Start here", "Important question", "Third question", "Ending"]) {
    await prompt.fill(text);
    await prompt.press("Enter");
    const answer = page.locator(".answer").last();
    await answer.getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" from " + text);
    await answer.getByText("Hello from " + text, { exact: true }).waitFor();
  }

  await prompt.fill("Unsent follow-up");
  const rail = page.getByRole("navigation", { name: "User messages" });
  const second = rail.getByRole("button", { name: "Jump to user message 2" });
  const marked = rail.getByRole("button", { name: "Jump to user message 2, bookmarked turn", exact: true });
  const save = rail.getByRole("button", { name: "Bookmark turn", exact: true });
  const remove = rail.getByRole("button", { name: "Remove bookmark" });
  const preview = rail.getByRole("group", { name: "Message preview" });
  const log = page.getByRole("log");
  const before = await log.evaluate(node => node.scrollTop);
  await second.hover();
  await preview.getByText("Important question", { exact: true }).waitFor();
  assert.equal(await save.getAttribute("aria-pressed"), "false");
  await save.click();
  await marked.waitFor();
  assert.equal(await remove.getAttribute("aria-pressed"), "true");
  assert.equal(await log.evaluate(node => node.scrollTop), before);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../bookmark.png"), scale: "css" });
  }
  await prompt.hover();
  await preview.waitFor({ state: "hidden" });
  assert.deepEqual(await marked.evaluate(node => {
    const dot = getComputedStyle(node, "::after");
    return [dot.width, dot.height, dot.opacity];
  }), ["2px", "2px", "1"]);

  await page.keyboard.press("Control+n");
  assert.ok(await rail.isHidden());
  await page.getByRole("button", { name: "Start here", exact: true }).click();
  await marked.press("ArrowRight");
  assert.ok(await remove.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  assert.ok(await marked.evaluate(node => node === document.activeElement));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await save.waitFor();
  assert.equal(await marked.count(), 0);
  assert.equal(await rail.locator("[data-bookmarked]").count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await prompt.inputValue(), "Unsent follow-up");
  assert.equal(fixture.exchanges.length, 4);
  await desktop.close(true);
});
