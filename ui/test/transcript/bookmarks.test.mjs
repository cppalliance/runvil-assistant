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
    const reply = " from " + text + (text === "Important question" ? ". Keep the useful detail readable while choosing a previous turn.".repeat(8) : "");
    fixture.finish(reply);
    await answer.getByText("Hello" + reply, { exact: true }).waitFor();
  }

  await prompt.fill("Unsent follow-up");
  const rail = page.getByRole("navigation", { name: "User messages" });
  const second = rail.getByRole("button", { name: "Jump to user message 2" });
  const marked = rail.getByRole("button", { name: "Jump to user message 2, bookmarked turn", exact: true });
  const save = rail.getByRole("button", { name: "Bookmark turn", exact: true });
  const remove = rail.getByRole("button", { name: "Remove bookmark" });
  const preview = rail.getByRole("group", { name: "Message preview" });
  const log = page.getByRole("log");
  const compact = await log.evaluate(node => ({
    margin: node.querySelector("article").getBoundingClientRect().left - node.getBoundingClientRect().left,
    hidden: document.getElementById("message-nav").hidden,
  }));
  assert.ok(compact.margin < 48 && compact.hidden, JSON.stringify(compact));
  await page.setViewportSize({ width: 1400, height: 758 });
  await rail.waitFor();
  const before = await log.evaluate(node => node.scrollTop);
  const target = await second.boundingBox();
  assert.ok(Math.abs(target.width - 36) < 1 && Math.abs(target.height - 10) < 1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await second.hover();
  await preview.getByText("Important question", { exact: true }).waitFor();
  assert.deepEqual(await rail.locator(".marker").evaluateAll(buttons => buttons.map(button => {
    const style = getComputedStyle(button, "::before");
    return [new DOMMatrix(style.transform).a, style.opacity];
  })), [[0.77, "0.4"], [1, "1"], [0.77, "0.4"], [0.54, "0.4"]]);
  assert.equal(await second.evaluate(node => getComputedStyle(node, "::before").transitionDuration), "0s");
  assert.deepEqual(await preview.evaluate(node => {
    const style = getComputedStyle(node), reply = node.querySelector("p");
    return [style.fontSize, style.lineHeight, reply.clientHeight <= 60, reply.scrollHeight > reply.clientHeight];
  }), ["14px", "20px", true, true]);
  assert.equal(await save.getAttribute("aria-pressed"), "false");
  await save.click();
  await marked.waitFor();
  assert.equal(await remove.getAttribute("aria-pressed"), "true");
  assert.equal(await log.evaluate(node => node.scrollTop), before);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [1400, 390]) {
      await page.setViewportSize({ width, height: 758 });
      if (width === 1400) {
        await marked.hover();
        await preview.waitFor();
      } else {
        await rail.waitFor({ state: "hidden" });
        assert.ok(await preview.isHidden());
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({
        path: join(process.env.ASSISTANT_SCREENSHOT, `navigation-preview-${theme}-${width}.png`), scale: "css",
      });
    }
  }
  await page.setViewportSize({ width: 1400, height: 758 });
  await prompt.hover();
  await preview.waitFor({ state: "hidden" });
  assert.deepEqual(await marked.evaluate(node => {
    const dot = getComputedStyle(node, "::after");
    return [dot.width, dot.height, dot.opacity];
  }), ["2px", "2px", "1"]);
  assert.equal(await marked.evaluate(node => new DOMMatrix(getComputedStyle(node, "::before").transform).a), 0.2308);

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
