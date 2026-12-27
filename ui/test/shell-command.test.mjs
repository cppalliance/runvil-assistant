import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

test("long commands stay complete for approval and expand from two lines in history", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  const prompt = page.getByRole("textbox", { name: "Message" });
  const command = ["echo start", "echo second", "echo third", "echo fourth", "echo finish"].join("\n");
  const wide = "echo " + "w".repeat(74);
  fixture.requestCommands(command, wide);
  await prompt.fill("Run both commands");
  await prompt.press("Enter");
  const card = page.locator(".approval");
  const review = card.locator("pre");
  await review.waitFor();
  assert.equal(await review.textContent(), command);
  assert.ok(await review.evaluate(el => el.scrollHeight <= el.clientHeight));
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText(wide, { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done");
  await page.getByText("Hello done", { exact: true }).waitFor();
  await page.getByText(/Worked for/).click();
  await page.getByText("Ran 2 commands", { exact: true }).click();
  const calls = page.locator(".tool-group details > summary");
  assert.deepEqual((await calls.allTextContents()).map(text => text.replace(/ in [1-9]\d*s$/, "")),
    ["Ran " + command, "Ran " + wide]);
  await calls.first().click();
  const expand = page.getByRole("button", { name: /^\$ echo start/ });
  await expand.waitFor();
  assert.equal(await expand.getAttribute("aria-expanded"), "false");
  const height = node => node.clientHeight / parseFloat(getComputedStyle(node).lineHeight);
  assert.ok(Math.abs(await expand.evaluate(height) - 2) < 0.1);
  await page.getByRole("button", { name: "Copy command" }).click();
  await page.waitForFunction(expected => window.copied === expected, command);
  assert.ok(await expand.isVisible());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../shell-command.png"), scale: "css" });
  }
  await expand.press("Enter");
  const first = page.locator(".script pre").first();
  await expand.waitFor({ state: "hidden" });
  assert.ok(await first.evaluate(height) >= 4.9);
  assert.equal(await first.textContent(), command);
  assert.ok(await first.evaluate(node => document.activeElement === node));
  await calls.first().click();
  await calls.first().click();
  assert.ok(await first.evaluate(height) >= 4.9);
  await calls.nth(1).click();
  const wrapped = page.getByRole("button", { name: /^\$ echo w/ });
  assert.ok(await wrapped.isHidden());
  await page.setViewportSize({ width: 390, height: 758 });
  await wrapped.waitFor();
  await wrapped.click();
  await wrapped.waitFor({ state: "hidden" });
  const second = page.locator(".script pre").nth(1);
  assert.ok(await second.evaluate(node => node.clientWidth >= node.scrollWidth && node.clientHeight >= node.scrollHeight));
  await desktop.close(true);
});
