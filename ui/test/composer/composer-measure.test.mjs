import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "../desktop.mjs";

test("hidden composer measurement cannot overflow while its resize callback is pending", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { launch, fixture } = await session(t);
  const { page } = await launch();
  const prompt = page.locator("#prompt");
  await page.setViewportSize({ width: 1100, height: 800 });
  await prompt.fill("Short draft");
  await prompt.evaluate(node => node.setSelectionRange(2, 7, "backward"));
  const previousWidth = await page.locator(".composer-measure").evaluate(node => node.style.width);
  await page.setViewportSize({ width: 540, height: 800 });
  // Recreate the pre-observer state in one task so a fast ResizeObserver cannot
  // hide the regression. The old measured width must not enlarge the document.
  const bounds = await page.evaluate(previousWidth => {
    const measure = document.querySelector(".composer-measure");
    const current = measure.style.width;
    measure.style.width = previousWidth;
    const result = {
      oldWidth: parseFloat(previousWidth),
      entryWidth: measure.parentElement.getBoundingClientRect().width,
      measuredWidth: measure.getBoundingClientRect().width,
      documentWidth: document.documentElement.scrollWidth,
      viewport: innerWidth,
    };
    measure.style.width = current;
    return result;
  }, previousWidth);
  assert.ok(bounds.oldWidth > bounds.entryWidth, JSON.stringify(bounds));
  assert.ok(bounds.measuredWidth <= bounds.entryWidth, JSON.stringify(bounds));
  assert.ok(bounds.documentWidth <= bounds.viewport, JSON.stringify(bounds));
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]),
    ["Short draft", 2, 7, "backward"]);
  await page.waitForFunction(() => document.querySelector(".composer").dataset.layout === "single");
  await prompt.fill("A sentence that wraps in the composer. ".repeat(20));
  await page.waitForFunction(() => document.querySelector(".composer").dataset.layout === "multiline");
  await prompt.fill("Short again");
  await page.waitForFunction(() => document.querySelector(".composer").dataset.layout === "single");
  assert.equal(fixture.exchanges.length, 0);
});
