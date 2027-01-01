import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { session } from "../desktop.mjs";

test("inline rename validates a captured title and cancels without taking outside focus", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "" && !document.getElementById("prompt")?.readOnly, undefined, { polling: 100 });
  const prompt = page.locator("#prompt");
  const row = title => page.getByRole("button", { name: title, exact: true });
  const editor = page.locator(".chat-rename-inline"), input = editor.locator("input");
  await prompt.fill("Captured title"); await row("Captured title").waitFor(); await prompt.press("Control+n");
  await prompt.fill("Other draft");
  await row("Other draft").waitFor();
  assert.equal(await prompt.evaluate(node => node === document.activeElement), true);
  try { await row("Captured title").dblclick(); }
  catch (cause) {
    const state = await page.evaluate(() => ({ titles: [...document.querySelectorAll("button.chat")].map(node => ({ text: node.textContent, hidden: node.hidden, visible: node.checkVisibility() })), inline: document.querySelector(".chat-rename-inline")?.textContent, sidebar: document.querySelector("#sidebar")?.hidden }));
    throw new Error(JSON.stringify(state), { cause });
  }
  await input.waitFor();
  assert.equal(await page.locator("button.chat[hidden]").isVisible(), false);
  assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, 14]);
  await input.fill("   "); await input.press("Enter");
  assert.equal(await editor.getByRole("alert").textContent(), "Enter a chat title.");
  assert.equal(await page.locator("button.chat", { hasText: "Captured title" }).textContent(), "Captured title");
  await input.fill("New name");
  await input.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await input.dispatchEvent("compositionstart");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.equal(await editor.isVisible(), true);
  await input.dispatchEvent("compositionend");
  await input.press("Escape");
  assert.equal(await row("Captured title").evaluate(el => el === document.activeElement), true);
  await row("Captured title").dblclick(); await input.fill("Discard");
  await prompt.click();
  assert.equal(await editor.count(), 0);
  assert.equal(await prompt.evaluate(el => el === document.activeElement), true);
  await row("Captured title").dblclick(); await input.fill("  Applied title  ");
  await editor.getByRole("button", { name: "Apply", exact: true }).click();
  await row("Applied title").waitFor();
  assert.equal(await row("Other draft").count(), 1);
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    if (width === 390) await page.locator("#toggle").click();
    await row("Applied title").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
    if (width === 1121) {
      await page.locator("#rename").getByRole("button", { name: "Cancel", exact: true }).click();
      await row("Applied title").dblclick();
    }
    await input.waitFor();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `chat-rename-${theme}-${width}.png`), scale: "css" });
    }
    await input.fill("Discard keyboard edit");
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    assert.equal(await row("Applied title").evaluate(el => el === document.activeElement), true);
  }
  await row("Applied title").click();
  assert.equal(await page.locator("#sidebar").isVisible(), false, "Narrow navigation remains immediate");
  await prompt.press("Control+Alt+r");
  await page.locator("#rename").waitFor();
  await page.locator("#rename input").fill("Hidden target renamed");
  await page.locator("#rename input").press("Enter");
  await page.locator("#rename").waitFor({ state: "hidden" });
  await desktop.close(true);
});
