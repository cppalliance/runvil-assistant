import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 75000 };
const label = "Resume code scrolling";
const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const near = (actual, expected, message = "scroll geometry") => assert.ok(
  actual.length === expected.length && actual.every((value, index) => Math.abs(value - expected[index]) <= 1),
  message + ": " + JSON.stringify({ actual, expected }),
);

async function start(t, title) {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page); await page.setViewportSize({ width: 1121, height: 800 });
  await page.locator("#prompt").fill(title); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const answer = await page.locator(".answer").elementHandle();
  return { fixture, desktop, page, answer,
    async append(delta, marker) {
      fixture.preview(delta);
      await page.waitForFunction(({ node, marker }) => node.textContent.includes(marker), { node: answer, marker });
      await frame(page);
    },
  };
}

test("independent code panes preserve reading while Resume follows inner code and keeps keyboard focus", options, async t => {
  const f = await start(t, "Independent live code"), { page } = f;
  const closed = Array.from({ length: 60 }, (_, index) => `// closed ${index}`).join("\n");
  let code = Array.from({ length: 70 }, (_, index) => `// line ${index} 雪`).join("\r\n") + "\r\n// " + "wide_".repeat(120);
  await f.append("\n\n```ts\n" + closed + "\n```\n\n```ts\n" + code, "wide_");
  const panes = page.locator(".answer .snippet pre"), pre = panes.nth(1);
  const resume = page.getByRole("button", { name: label, exact: true });
  assert.ok(await pre.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop <= 3));
  assert.equal(await resume.count(), 0);
  await panes.nth(0).evaluate(node => { node.scrollTop = 75; node.dispatchEvent(new Event("scroll")); });
  await pre.evaluate(node => { node.scrollTop = 100; node.scrollLeft = 60; node.dispatchEvent(new Event("scroll")); });
  const firstTop = await panes.nth(0).evaluate(node => node.scrollTop);
  const reading = await pre.evaluate(node => [node.scrollTop, node.scrollLeft]);
  near(reading, [100, 60]);
  const outer = await page.locator("#transcript").evaluate(node => node.scrollTop);
  assert.equal(await resume.count(), 0, "moving up alone does not claim unseen code");
  code += "\r\n// first new tail"; await f.append("\r\n// first new tail", "first new tail");
  await resume.waitFor();
  assert.equal(await resume.count(), 1, "a closed earlier block never gains Resume");
  near([await panes.nth(0).evaluate(node => node.scrollTop)], [firstTop]);
  near(await pre.evaluate(node => [node.scrollTop, node.scrollLeft]), reading);
  assert.ok(Math.abs(await page.locator("#transcript").evaluate(node => node.scrollTop) - outer) <= 1);
  await page.locator("#create").click();
  code += "\r\n// hidden growth"; await f.append("\r\n// hidden growth", "hidden growth");
  await page.locator("nav .chat").filter({ hasText: "Independent live code" }).click(); await frame(page);
  near(await pre.evaluate(node => [node.scrollTop, node.scrollLeft]), reading);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resume.press("Enter");
  assert.ok(await pre.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop <= 3));
  assert.equal(await resume.getAttribute("aria-disabled"), "true");
  assert.ok(await resume.evaluate(node => node === document.activeElement));
  code += "\r\n// focused control growth"; await f.append("\r\n// focused control growth", "focused control growth");
  assert.ok(await resume.evaluate(node => node === document.activeElement));
  assert.equal(await pre.locator("code").textContent(), code);
  assert.ok(await pre.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop <= 3));
  near([await pre.evaluate(node => node.scrollLeft)], [reading[1]]);
  await page.locator("#prompt").focus();
  await pre.evaluate(node => { node.scrollTop = 120; node.dispatchEvent(new Event("scroll")); });
  const terminalTop = await pre.evaluate(node => node.scrollTop);
  code += "\r\n// terminal source"; await f.append("\r\n// terminal source", "terminal source");
  await resume.waitFor(); await resume.focus();
  f.fixture.finish("\n```\n\nFinished."); await page.locator(".answer-actions").waitFor();
  assert.equal(await resume.count(), 0);
  near([await pre.evaluate(node => node.scrollTop)], [terminalTop]);
  assert.ok(await pre.evaluate(node => node === document.activeElement));
  assert.equal(await pre.locator("code").textContent(), code);
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.followCopy = text; }; });
  await page.getByRole("button", { name: "Copy code", exact: true }).nth(1).click();
  assert.equal(await page.evaluate(() => window.followCopy), code);
  await page.getByRole("button", { name: "View code in Files", exact: true }).nth(1).click();
  assert.equal(await page.locator("#file-source").textContent(), code);
  assert.equal(f.fixture.exchanges.length, 1);
  await f.desktop.close(true);
});

test("a terminal reply received in the background retains paused code geometry when reopened", options, async t => {
  const f = await start(t, "Background terminal code"), { page } = f;
  let code = Array.from({ length: 80 }, (_, index) => `// line ${index}`).join("\n") + "\n// " + "wide_".repeat(120);
  await f.append("\n\n```ts\n" + code, "wide_");
  const pre = page.locator(".answer .snippet pre");
  await pre.evaluate(node => { node.scrollTop = 150; node.scrollLeft = 50; node.dispatchEvent(new Event("scroll")); });
  const before = await pre.evaluate(node => [node.scrollTop, node.scrollLeft]);
  near(before, [150, 50]);
  await page.locator("#create").click();
  code += "\n// hidden terminal growth";
  await f.append("\n// hidden terminal growth", "hidden terminal growth");
  f.fixture.finish("\n```\n\nFinished in the background.");
  await page.waitForFunction(node => node.textContent.includes("Finished in the background."), f.answer);
  const hidden = await f.answer.evaluate(node => {
    const pre = node.querySelector("pre"); return [pre.isConnected, pre.clientHeight, pre.scrollTop, pre.scrollLeft];
  });
  assert.deepEqual(hidden.slice(0, 2), [false, 0]);
  await page.locator("nav .chat").filter({ hasText: "Background terminal code" }).click(); await frame(page);
  near(await pre.evaluate(node => [node.scrollTop, node.scrollLeft]), before, "hidden geometry " + JSON.stringify(hidden));
  assert.equal(await page.getByRole("button", { name: label, exact: true }).count(), 0);
  assert.equal(await pre.locator("code").textContent(), code);
  await f.desktop.close(true);
});

test("a following pane completes at its newest bottom after hidden growth", options, async t => {
  const f = await start(t, "Following background completion"), { page } = f;
  const code = Array.from({ length: 80 }, (_, index) => `// before ${index}`).join("\n");
  await f.append("\n\n~~~ts\n" + code, "before 79");
  const pre = page.locator(".answer .snippet pre");
  assert.ok(await pre.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop <= 3));
  await page.locator("#create").click();
  const tail = "\n" + Array.from({ length: 40 }, (_, index) => `// after ${index}`).join("\n");
  await f.append(tail, "after 39");
  f.fixture.finish("\n~~~\n\nBackground following done.");
  await page.waitForFunction(node => node.textContent.includes("Background following done."), f.answer);
  await page.locator("nav .chat").filter({ hasText: "Following background completion" }).click(); await frame(page);
  const geometry = await pre.evaluate(node => ({ top: node.scrollTop, height: node.scrollHeight, client: node.clientHeight }));
  assert.ok(geometry.height - geometry.client - geometry.top <= 3, JSON.stringify(geometry));
  assert.equal(await page.getByRole("button", { name: label, exact: true }).count(), 0);
  await f.desktop.close(true);
});

for (const surface of ["composer", "files"]) {
  test(`terminal code preserves paused reading after ${surface} visibility returns`, options, async t => {
    const f = await start(t, "Code visibility " + surface), { page } = f;
    let code = Array.from({ length: 80 }, (_, index) => `// visible ${index}`).join("\n") + "\n// " + "wide_".repeat(120);
    await f.append("\n\n```ts\n" + code, "wide_");
    const pre = page.locator(".answer .snippet pre");
    await pre.evaluate(node => { node.scrollTop = 160; node.scrollLeft = 45; node.dispatchEvent(new Event("scroll")); });
    const before = await pre.evaluate(node => [node.scrollTop, node.scrollLeft]);
    if (surface === "composer") {
      await page.locator("#expand-prompt").click();
      assert.equal(await page.locator("#expand-prompt").getAttribute("aria-expanded"), "true");
      assert.equal(await pre.evaluate(node => node.clientHeight), 0);
    } else {
      await page.locator("#toggle-panel").click();
      await page.getByRole("button", { name: "Enter full view", exact: true }).click();
      assert.ok(await page.locator("main").evaluate(node => node.inert));
    }
    code += "\n// terminal while covered";
    await f.append("\n// terminal while covered", "terminal while covered");
    f.fixture.finish("\n```\n\nCovered completion.");
    await page.waitForFunction(node => node.textContent.includes("Covered completion."), f.answer);
    if (surface === "composer") await page.locator("#expand-prompt").click();
    else await page.keyboard.press("Control+Alt+b");
    await frame(page);
    near(await pre.evaluate(node => [node.scrollTop, node.scrollLeft]), before);
    assert.equal(await pre.locator("code").textContent(), code);
    assert.equal(await page.getByRole("button", { name: label, exact: true }).count(), 0);
    await f.desktop.close(true);
  });
}
