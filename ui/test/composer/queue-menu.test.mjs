import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("move queued requests with their files while running or paused", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const list = page.getByRole("region", { name: "Queued messages" });
  const actions = list.getByRole("button", { name: "Queued message actions" });
  const menu = list.getByRole("menu", { name: "Queued message actions" });
  const up = menu.getByRole("menuitem", { name: "Move up" });
  const down = menu.getByRole("menuitem", { name: "Move down" });
  const order = () => list.locator("li span").allTextContents();
  const focused = element => element.evaluate(node => node === document.activeElement);
  const anchored = async trigger => {
    await menu.evaluate(async node => {
      let deadline;
      try {
        await Promise.race([
          Promise.all(node.getAnimations().map(animation => animation.finished)),
          new Promise((_, reject) => {
            deadline = setTimeout(() => reject(new Error("Queued menu entrance animation did not finish")), 1000);
          }),
        ]);
      } finally {
        clearTimeout(deadline);
      }
    });
    const { box, anchor } = await trigger.evaluate(node => {
      const popup = node.nextElementSibling;
      if (!popup?.matches(":popover-open")) throw Error("Queued menu is no longer open beside its trigger");
      return { box: popup.getBoundingClientRect().toJSON(), anchor: node.getBoundingClientRect().toJSON() };
    });
    assert.ok(Math.abs(box.x + box.width - anchor.x - anchor.width) < 2, JSON.stringify(box));
    assert.ok(Math.abs(box.y + box.height - anchor.y) < 2, JSON.stringify(box));
  };
  const next = async text => {
    await page.locator(".question").last().getByText(text, { exact: true }).waitFor();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  };
  const add = async text => {
    await editor.fill(text);
    await editor.press("Control+Enter");
  };
  await editor.fill("Plan");
  await editor.press("Enter");
  await next("Plan");
  await add("Summarize");
  await actions.first().click();
  await menu.getByRole("menuitem", { name: "Edit message" }).waitFor();
  assert.ok(await up.isHidden() && await down.isHidden());
  await page.keyboard.press("Escape");
  await page.locator("#source").setInputFiles({
    name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("only in this turn"),
  });
  await page.locator("#selected").getByText("notes.txt").waitFor();
  await add("Read the file");
  await add("Start here");
  await editor.fill("Still writing");
  await editor.evaluate(node => node.setSelectionRange(1, 4));
  await actions.first().click();
  await down.waitFor();
  assert.ok(await up.isHidden());
  await down.click();
  assert.ok(await focused(actions.nth(1)));
  assert.deepEqual(await order(), ["notes.txt · Read the file", "Summarize", "Start here"]);
  await actions.nth(1).press("Enter");
  await up.waitFor();
  assert.ok(await focused(menu.getByRole("menuitem", { name: "Edit message" })));
  await page.keyboard.press("ArrowUp");
  assert.ok(await focused(down));
  await anchored(actions.nth(1));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../queue-menu.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await focused(actions.nth(1)));
  await actions.last().click();
  await up.waitFor();
  assert.ok(await down.isHidden());
  await up.click();
  await actions.nth(1).press("Enter");
  await up.waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.deepEqual(await order(), ["Start here", "notes.txt · Read the file", "Summarize"]);
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]),
    ["Still writing", 1, 4]);
  await actions.first().click();
  await down.waitFor();
  fixture.finish(" done");
  await next("Start here");
  assert.ok(await menu.isHidden());
  assert.equal(fixture.exchanges.length, 2);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /only in this turn|Still writing/);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  const resume = list.getByRole("button", { name: "Resume" });
  await resume.waitFor();
  await page.setViewportSize({ width: 390, height: 758 });
  await actions.last().click();
  await up.waitFor();
  const box = await menu.boundingBox();
  await anchored(actions.last());
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height < 758);
  await up.click();
  assert.deepEqual(await order(), ["Summarize", "notes.txt · Read the file"]);
  assert.equal(fixture.exchanges.length, 2);
  await resume.click();
  await next("Summarize");
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /only in this turn|Still writing/);
  fixture.finish(" now");
  await next("Read the file");
  assert.ok(await list.isHidden());
  assert.equal(fixture.exchanges.length, 4);
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages.at(-1)), /only in this turn/);
  assert.equal(await editor.inputValue(), "Still writing");
  await desktop.close(true);
});
