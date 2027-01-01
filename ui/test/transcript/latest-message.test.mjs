import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 65000 };
const frames = (page, count = 2) => page.evaluate(count => new Promise(resolve => {
  const next = () => { if (--count <= 0) resolve(); else requestAnimationFrame(next); };
  requestAnimationFrame(next);
}), count);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1, JSON.stringify({ actual, expected }));
const gap = transcript => transcript.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop);
const setGap = (transcript, value) => transcript.evaluate((node, value) => {
  node.scrollTop = node.scrollHeight - node.clientHeight - value;
  node.dispatchEvent(new Event("scroll"));
  return node.scrollTop;
}, value);

async function start(t, title) {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 }); await chooseModel(page);
  await page.locator("#prompt").fill(title); await page.locator("#send").click();
  const answer = page.locator(".answer").last(); await answer.getByText("Hello", { exact: true }).waitFor();
  return { fixture, desktop, page, answer, transcript: page.locator("#transcript"), latest: page.locator("#latest") };
}

test("10px transcript pinning preserves nearby reading while the 96px cue stays independent", options, async t => {
  const f = await start(t, "Nearby transcript reading"), { page, fixture, transcript, latest, answer } = f;
  fixture.preview("\n\n" + Array.from({ length: 65 }, (_, index) => `Reading paragraph ${index}.`).join("\n\n"));
  await answer.getByText("Reading paragraph 64.", { exact: true }).waitFor(); await frames(page);
  await page.locator("#prompt").fill("Keep this reading draft");
  for (const distance of [9, 10, 96, 97]) {
    const before = await setGap(transcript, distance); await frames(page);
    near(await gap(transcript), distance);
    assert.equal(await latest.getAttribute("aria-hidden"), String(distance <= 96));
    const marker = `Boundary growth ${distance}.`;
    fixture.preview("\n\n" + marker);
    await answer.getByText(marker, { exact: true }).waitFor(); await frames(page);
    if (distance < 10) near(await gap(transcript), 0);
    else near(await transcript.evaluate(node => node.scrollTop), before);
  }
  const reading = await setGap(transcript, 50);
  fixture.preview("\n\nNew text below the nearby reader.");
  await answer.getByText("New text below the nearby reader.", { exact: true }).waitFor(); await frames(page);
  near(await transcript.evaluate(node => node.scrollTop), reading);
  await page.locator("#create").click();
  await page.locator("nav .chat").filter({ hasText: "Nearby transcript reading" }).click(); await frames(page);
  near(await transcript.evaluate(node => node.scrollTop), reading);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep this reading draft");
  fixture.finish("\n\nFinished below the reader.");
  await page.locator(".answer-actions").waitFor(); await frames(page);
  near(await transcript.evaluate(node => node.scrollTop), reading);
  await f.desktop.close(true);
});

test("latest jumps yield to wheel, pointer and chat departure while nested code keeps native scrolling", options, async t => {
  const f = await start(t, "Interrupt the latest jump"), { page, fixture, transcript, latest } = f;
  const prose = Array.from({ length: 100 }, (_, index) => `Scrollable paragraph ${index}.`).join("\n\n");
  const code = Array.from({ length: 120 }, (_, index) => `// code line ${index}`).join("\n");
  fixture.finish("\n\n" + prose + "\n\n```ts\n" + code + "\n```\n\nLast paragraph.");
  await page.locator(".answer-actions").waitFor();
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep this jump draft");
  await transcript.evaluate(node => {
    const scrollTo = node.scrollTo.bind(node);
    window.latestCalls = [];
    node.scrollTo = options => { window.latestCalls.push({ ...options }); scrollTo(options); };
  });
  const begin = async () => {
    await transcript.evaluate(node => { node.scrollTop = 0; }); await latest.waitFor({ state: "visible" });
    await latest.click();
    await page.waitForFunction(() => {
      const node = document.querySelector("#transcript");
      return node.scrollTop > 10 && node.scrollHeight - node.clientHeight - node.scrollTop > 300;
    });
  };
  await begin();
  const bounds = await transcript.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 60);
  await page.mouse.wheel(0, -80); await frames(page, 12);
  assert.equal(await page.evaluate(() => window.latestCalls.at(-1).behavior), "instant");
  assert.ok(await gap(transcript) > 96);
  await begin();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 60); await page.mouse.down(); await page.mouse.up();
  await frames(page, 12);
  assert.equal(await page.evaluate(() => window.latestCalls.at(-1).behavior), "instant");
  assert.ok(await gap(transcript) > 96);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await begin(); await page.locator("#create").click();
  const departed = await page.evaluate(() => window.latestCalls.at(-1));
  assert.equal(departed.behavior, "instant");
  assert.equal(await prompt.inputValue(), "");
  const count = await page.evaluate(() => window.latestCalls.length);
  await transcript.dispatchEvent("scrollend"); await frames(page, 12);
  assert.equal(await page.evaluate(() => window.latestCalls.length), count);
  await page.locator("nav .chat").filter({ hasText: "Interrupt the latest jump" }).click(); await frames(page);
  near(await transcript.evaluate(node => node.scrollTop), departed.top);
  assert.equal(await prompt.inputValue(), "Keep this jump draft");
  const pre = page.locator(".answer .snippet pre");
  await pre.scrollIntoViewIfNeeded(); await pre.evaluate(node => { node.scrollTop = 100; }); await frames(page);
  const outer = await transcript.evaluate(node => node.scrollTop), inner = await pre.boundingBox();
  const beforeInner = await page.evaluate(() => window.latestCalls.length);
  await page.mouse.move(inner.x + inner.width / 2, inner.y + inner.height / 2); await page.mouse.wheel(0, 100);
  await page.waitForFunction(() => document.querySelector(".answer .snippet pre").scrollTop > 100); await frames(page, 12);
  near(await transcript.evaluate(node => node.scrollTop), outer);
  assert.equal(await page.evaluate(() => window.latestCalls.length), beforeInner);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await transcript.evaluate(node => { node.scrollTop = 0; }); await latest.press("Enter"); await frames(page);
  near(await gap(transcript), 0);
  assert.equal(await page.evaluate(() => window.latestCalls.at(-1).behavior), "instant");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "prompt");
  assert.equal(await prompt.inputValue(), "Keep this jump draft");
  await f.desktop.close(true);
});
