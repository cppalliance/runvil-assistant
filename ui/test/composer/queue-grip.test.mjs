import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("reorder by grip, cancel and discard an unfinished drag when the reply arrives", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { launch, fixture } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const list = page.getByRole("region", { name: "Queued messages" });
  const grips = list.getByRole("button", { name: /^Reorder queued message/ });
  const status = list.getByRole("status");
  const order = () => list.locator("li span").allTextContents();
  async function startDrag(from, distance) {
    const grip = grips.nth(from);
    await grip.hover();
    const box = await grip.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + distance, { steps: 5 });
  }
  async function add(text) {
    await editor.fill(text);
    await editor.press("Control+Enter");
  }
  await editor.fill("Plan");
  await editor.press("Enter");
  await page.locator(".answer").getByText("Hello").waitFor();
  await add("A");
  assert.equal(await grips.count(), 0);
  await add("B");
  await add("C");
  await editor.fill("Draft stays");
  await startDrag(0, 4);
  await page.mouse.up();
  assert.equal(await status.textContent(), "");
  await startDrag(0, 62);
  assert.equal(await status.textContent(), "Position 3 of 3");
  const handle = await grips.first().boundingBox();
  assert.ok(handle.x + handle.width + 2 <= (await list.locator("li span").first().boundingBox()).x);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../queue-grip.png"), scale: "css" });
  }
  await page.mouse.up();
  assert.equal(await status.textContent(), "Message dropped");
  assert.deepEqual(await order(), ["B", "C", "A"]);
  assert.equal(await grips.last().getAttribute("aria-label"), "Reorder queued message 3: A");
  assert.ok(await grips.last().evaluate(node => node === document.activeElement));
  await page.keyboard.press("Space");
  assert.equal(await status.textContent(), "Message picked up");
  await page.keyboard.press("ArrowUp");
  assert.equal(await status.textContent(), "Position 2 of 3");
  await page.keyboard.press("Escape");
  assert.equal(await status.textContent(), "Reordering cancelled");
  assert.deepEqual(await order(), ["B", "C", "A"]);
  await grips.last().press("Space");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.equal(await status.textContent(), "Position 1 of 3");
  await page.keyboard.press("Space");
  assert.deepEqual(await order(), ["A", "B", "C"]);
  await page.setViewportSize({ width: 390, height: 640 });
  for (const text of ["D", "E", "F", "G", "H"]) await add(text);
  await editor.fill("Still a draft");
  await startDrag(0, 163);
  await list.getByText("Position 8 of 8").waitFor();
  await page.mouse.up();
  assert.deepEqual(await order(), ["B", "C", "D", "E", "F", "G", "H", "A"]);
  assert.ok(await list.evaluate(node => node.scrollTop > 0 && node.clientWidth === node.scrollWidth));
  await startDrag(0, 70);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await status.textContent(), "Reordering cancelled");
  await startDrag(0, 70);
  fixture.finish(" ready");
  await page.locator(".question").last().getByText("B", { exact: true }).waitFor();
  await page.mouse.up();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages.at(-1)), /B/);
  assert.deepEqual(await order(), ["C", "D", "E", "F", "G", "H", "A"]);
  assert.equal(await editor.inputValue(), "Still a draft");
  await desktop.close(true);
});
