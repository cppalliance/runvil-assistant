import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("context tooltip stays readable without changing reported usage, model identity or turn controls", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  let report = { tokens: 0, window: 32000 };
  const commands = [];
  const replies = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      if (wire.kind === "turn" && wire.event.kind === "answer") {
        Object.assign(wire.event, report);
        replies.push(wire.event);
      }
      client.send(JSON.stringify(wire));
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection").textContent === "");
  await chooseModel(page);
  const prompt = page.locator("#prompt"), context = page.locator("#context");
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const gauge = context.getByRole("img"), tip = page.locator("#context-tip");
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const finish = async text => {
    const completed = await page.locator(".answer-actions").count();
    await prompt.fill(text); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(" complete", 1000);
    await stop.waitFor({ state: "hidden" });
    await page.waitForFunction(count => document.querySelectorAll(".answer-actions").length === count + 1, completed);
    await page.locator(".answer").last().getByText("Hello complete", { exact: true }).waitFor();
    assert.deepEqual({ tokens: replies.at(-1)?.tokens, window: replies.at(-1)?.window }, report);
  };
  assert.ok(await context.isHidden());
  await finish("Report zero usage");
  await gauge.getAttribute("aria-label").then(value => assert.equal(value, "Context usage: 0%"));
  assert.equal(await gauge.locator("circle").last().getAttribute("opacity"), "0");
  await prompt.fill("Keep this draft");
  await prompt.click();
  await page.locator("#chat-instructions").focus(); await page.keyboard.press("Tab");
  assert.ok(await gauge.evaluate(node => node === document.activeElement));
  await tip.getByText("0% used (100% left)", { exact: true }).waitFor();
  await tip.getByText("0k / 32k tokens used", { exact: true }).waitFor();
  assert.equal(await gauge.evaluate(node => getComputedStyle(node).outlineStyle), "solid");
  await page.keyboard.press("Escape"); assert.ok(await tip.isHidden());
  await prompt.focus(); await page.mouse.move(0, 0); await gauge.hover(); await tip.waitFor();
  await page.mouse.move(0, 0); await tip.waitFor({ state: "hidden" });

  const geometry = async () => {
    await gauge.focus(); await tip.waitFor(); await settle();
    const [target, glyph, popup, viewport] = await Promise.all([
      gauge.boundingBox(), gauge.locator("svg").boundingBox(), tip.boundingBox(), page.evaluate(() => innerWidth),
    ]);
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.1, `${actual} near ${expected}`);
    near(target.width, 24); near(target.height, 24);
    near(glyph.width, 14); near(glyph.height, 14);
    near(popup.width, 152);
    assert.ok(popup.x >= 8 && popup.x + popup.width <= viewport - 8);
    assert.ok(Math.abs(target.y - popup.y - popup.height - 4) < 1);
    const center = Math.max(8, Math.min(target.x + target.width / 2 - 76, viewport - 160));
    assert.ok(Math.abs(popup.x - center) < 1);
    assert.ok(popup.y >= 44);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  };
  for (const theme of ["light", "dark"]) for (const width of [1121, 390]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.setViewportSize({ width, height: 900 }); await settle();
    const chooser = await page.locator("#choose").boundingBox();
    await geometry();
    assert.deepEqual(await page.locator("#choose").boundingBox(), chooser);
    assert.equal(await tip.evaluate(node => getComputedStyle(node).backgroundColor),
      await page.locator(".composer-body").evaluate(node => getComputedStyle(node).backgroundColor));
    if (process.env.ASSISTANT_SCREENSHOT) {
      const cdp = await page.context().newCDPSession(page);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(join(process.env.ASSISTANT_SCREENSHOT, `context-meter-${theme}-${width}.png`), Buffer.from(data, "base64"));
      await cdp.detach();
    }
    await prompt.focus();
  }
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await gauge.focus(); await tip.waitFor();
  assert.equal(await tip.evaluate(node => getComputedStyle(node).borderTopStyle), "solid");
  assert.equal(await gauge.evaluate(node => getComputedStyle(node).outlineStyle), "solid");
  assert.equal(await gauge.locator("circle").last().evaluate(node => getComputedStyle(node).transitionDuration), "0s");
  await page.emulateMedia({ forcedColors: "none", reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 780, height: 1400 }); await prompt.click();
  const baseline = await page.evaluate(() => devicePixelRatio);
  for (let percent = 110; percent <= 200; percent += 10) {
    await page.keyboard.press("Control+=");
    await page.waitForFunction(({ baseline, percent }) => Math.abs(devicePixelRatio / baseline - percent / 100) < 0.015, { baseline, percent });
  }
  await geometry();
  await page.keyboard.press("Control+0");
  await page.waitForFunction(baseline => Math.abs(devicePixelRatio / baseline - 1) < 0.015, baseline);
  await page.setViewportSize({ width: 1121, height: 900 });
  await page.locator("#generation-limit").click();
  const limit = page.locator("#generation-limit-dialog"); await limit.waitFor();
  const limitSize = await limit.evaluate(node => ({
    actual: node.getBoundingClientRect().width,
    expected: Math.min(29 * parseFloat(getComputedStyle(document.documentElement).fontSize),
      innerWidth - 2 * parseFloat(getComputedStyle(document.documentElement).fontSize)),
  }));
  assert.ok(Math.abs(limitSize.actual - limitSize.expected) < 0.1, JSON.stringify(limitSize));
  await page.keyboard.press("Escape"); await limit.waitFor({ state: "hidden" });

  const select = async selector => {
    await page.locator("#choose").click(); await page.locator("#model").fill(selector);
    await page.getByRole("button", { name: "Use model" }).click();
  };
  await select("openrouter/vendor/swift"); assert.ok(await context.isHidden());
  await select("openrouter/vendor/fixture"); await gauge.waitFor();
  assert.equal(await gauge.getAttribute("aria-label"), "Context usage: 0%");
  assert.equal(await prompt.inputValue(), "Keep this draft");
  report = { tokens: null, window: 32000 }; await finish("Unknown token usage");
  assert.ok(await context.isHidden());
  report = { tokens: 1000, window: null }; await finish("Unknown context limit"); assert.ok(await context.isHidden());
  report = { tokens: 16000, window: 32000 }; await finish("Half full");
  await gauge.focus(); await tip.getByText("50% full", { exact: true }).waitFor();
  await prompt.fill("Keep streaming"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await stop.waitFor();
  await gauge.focus(); await tip.waitFor();
  assert.ok(await gauge.evaluate(node => node === document.activeElement));
  assert.ok(await context.evaluate(node => node.matches(":not(.dismissed):is(:hover, :focus-within)")));
  const stops = commands.filter(command => command.kind === "stop").length;
  await page.keyboard.press("Escape"); assert.ok(await tip.isHidden());
  assert.equal(commands.filter(command => command.kind === "stop").length, stops);
  assert.ok(await stop.isVisible());
  await stop.click();
  await desktop.close(true);
});
