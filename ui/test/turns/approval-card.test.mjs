import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("approval options and local keys preserve the exact request, draft and one decision", {
  skip: process.platform !== "win32", timeout: 85000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const decisions = [], stops = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => {
    const message = JSON.parse(String(payload));
    if (message.kind === "decide") decisions.push(message);
    if (message.kind === "stop") stops.push(message);
  }));
  await page.reload(); await chooseModel(page);
  const path = "/" + "long-request-".repeat(12) + "secret.txt", prompt = page.locator("#prompt");
  fixture.requestCommands({ path, offset: 1, limit: 1 });
  await prompt.fill("Review this exact request"); await page.locator("#send").click();
  const card = page.getByRole("region", { name: "Permission requested · Read", exact: true });
  await card.waitFor(); assert.ok(await card.getByText(path, { exact: true }).isVisible());
  assert.equal(await card.getByRole("menuitem").count(), 0);
  await prompt.fill("Keep my unsent draft"); await prompt.focus(); await prompt.press("Escape");
  assert.equal(decisions.length, 0);
  const trigger = card.getByRole("button", { name: "Approval options", exact: true });
  const menu = page.getByRole("menu", { name: "Approval options", exact: true });
  await trigger.click(); await menu.waitFor(); await menu.press("Escape");
  assert.ok(await trigger.evaluate(node => document.activeElement === node));
  await trigger.press("Enter"); await menu.waitFor(); assert.equal(decisions.length, 0);
  await menu.press("Escape");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 900 }); await card.scrollIntoViewIfNeeded();
      assert.equal(await card.evaluate(node => getComputedStyle(node).borderRadius), "20px");
      assert.ok(await card.evaluate(node => node.scrollWidth <= node.clientWidth));
      if (width === 390) assert.equal(await card.locator(".approval-actions").evaluate(node => getComputedStyle(node).flexDirection), "column");
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `approval-card-${theme}-${width}.png`), scale: "css" });
    }
  }
  await card.focus();
  await card.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await card.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.equal(decisions.length, 0); await card.press("Escape");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(decisions.length, 1); assert.equal(decisions[0].decision, "deny");
  assert.equal(stops.length, 0); assert.equal(await prompt.inputValue(), "Keep my unsent draft");
  fixture.finish(" denied"); await page.locator(".answer-actions").waitFor();
  fixture.requestCommands({ target_directory: "/" });
  await prompt.fill("Allow this one listing"); await page.getByRole("button", { name: "Send", exact: true }).click();
  const next = page.getByRole("region", { name: "Permission requested · ListDir", exact: true });
  await next.waitFor(); await next.focus(); await next.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(decisions.map(message => message.decision), ["deny", "once"]);
  fixture.finish(" allowed"); await page.locator(".answer-actions").last().waitFor();
  await desktop.close(true);
});
