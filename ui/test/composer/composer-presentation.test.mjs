import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("composer presents a compact input, multiline expansion, truthful Send reasons and the selected keyboard mode", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { launch, fixture } = await session(t);
  const { page } = await launch();
  await chooseModel(page);
  await page.setViewportSize({ width: 1121, height: 800 });
  const prompt = page.locator("#prompt"), send = page.locator("#send");
  const shell = page.locator(".composer"), description = page.locator("#send-description");
  await prompt.click();
  await prompt.fill("");
  assert.equal(await send.isDisabled(), true);
  await description.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await page.locator("#send-reason").waitFor({ state: "visible" });
  assert.equal(await send.getAttribute("title"), "Write a message or attach an image.");
  await page.keyboard.press("Enter");
  assert.equal(fixture.exchanges.length, 0);
  await prompt.fill("Short prompt");
  await page.waitForFunction(() => document.querySelector(".composer").dataset.layout === "single");
  assert.equal(await send.isEnabled(), true);
  const bounds = await send.boundingBox();
  assert.equal(bounds.width, 28); assert.equal(bounds.height, 28);
  await prompt.press("End");
  await prompt.press("Shift+Enter");
  await page.keyboard.type("Second line");
  await page.waitForFunction(() => document.querySelector(".composer").dataset.layout === "multiline");
  const draft = await prompt.inputValue();
  await prompt.evaluate(node => node.setSelectionRange(1, 5));
  await prompt.press("Control+Shift+e");
  assert.equal(await page.locator("#expand-prompt").getAttribute("aria-expanded"), "true");
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd]), [1, 5]);
  await prompt.press("Escape");
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(fixture.exchanges.length, 0);
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  assert.equal(await page.locator(".composer-body").evaluate(node => getComputedStyle(node).outlineStyle), "solid");
  assert.equal(await page.locator(".composer-body").evaluate(node => parseFloat(getComputedStyle(node).transitionDuration)), 0);
  await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
  await prompt.fill("Short");
  for (const [width, radius] of [[640, "999px"], [639, "24px"]]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(radius => getComputedStyle(document.querySelector(".composer-body")).borderTopLeftRadius === radius, radius);
  }

  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const [size, width] of [["normal", 1121], ["narrow", 390]]) {
      await page.setViewportSize({ width, height: 800 });
      await prompt.fill("Review this change");
      await prompt.press("ArrowLeft");
      assert.ok(await shell.evaluate(node => node.getBoundingClientRect().right <= innerWidth));
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
      if (process.env.ASSISTANT_SCREENSHOT) {
        const protocol = await page.context().newCDPSession(page);
        const { data } = await protocol.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        await writeFile(join(process.env.ASSISTANT_SCREENSHOT, `composer-${theme}-${size}.png`), Buffer.from(data, "base64"));
        await protocol.detach();
      }
    }
  }
  await page.setViewportSize({ width: 1121, height: 800 });
  await prompt.press("Control+Comma");
  await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "General", exact: true }).click();
  await page.locator("#send-key").selectOption("ctrlEnter");
  await page.getByRole("button", { name: "Close settings", exact: true }).click();
  await prompt.fill("Keyboard mode");
  await prompt.press("End"); await prompt.press("Enter");
  assert.equal(await prompt.inputValue(), "Keyboard mode\n");
  assert.equal(fixture.exchanges.length, 0);
  await prompt.evaluate(node => {
    for (const extra of [{ isComposing: true }, { repeat: true }]) {
      node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", ctrlKey: true, bubbles: true, cancelable: true, ...extra }));
    }
  });
  assert.equal(await prompt.inputValue(), "Keyboard mode\n");
  assert.equal(fixture.exchanges.length, 0);
  await prompt.press("Control+Enter");
  await page.locator("#transcript article").first().waitFor();
  assert.equal(await prompt.inputValue(), "");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await prompt.fill("Queued revision");
  await prompt.press("Control+Enter");
  const queued = page.getByRole("region", { name: "Queued messages" });
  await queued.getByRole("button", { name: "Queued message actions" }).first().click();
  await queued.getByRole("menuitem", { name: "Edit message" }).click();
  await send.focus();
  fixture.finish(" done");
  await description.waitFor({ state: "hidden" });
  assert.equal(await description.evaluate(node => getComputedStyle(node).display), "none");
  assert.equal(await prompt.evaluate(node => document.activeElement === node), true);
  assert.equal(await prompt.inputValue(), "Queued revision");
});
