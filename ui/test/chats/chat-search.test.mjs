import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("chat search finds loaded and restored message content, opens its turn, and preserves cancellation state", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  let desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  const send = async (question, answer, count) => {
    await page.locator("#prompt").fill(question); await page.locator("#prompt").press("Enter");
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(answer);
    await page.waitForFunction(n => document.querySelectorAll(".answer-actions").length === n, count);
  };
  await send("Shared title", " First reply\n\n" + "Earlier paragraph.\n\n".repeat(30), 1);
  await send("The matching turn", " Sapphire otter phrase\n\n" + "Later paragraph.\n\n".repeat(30), 2);
  await page.locator("#create").click(); await chooseModel(page);
  await send("Shared title", " Different reply", 1);
  const exchanges = fixture.exchanges.length;
  await page.locator("#prompt").fill("Keep this newer draft");
  await page.locator("#source").setInputFiles({ name: "search-note.txt", mimeType: "text/plain", buffer: Buffer.from("A Files preview") });
  await page.getByRole("button", { name: "Open file search-note.txt", exact: true }).click();
  await page.locator("#prompt").focus();
  await page.locator("#prompt").evaluate(node => node.setSelectionRange(5, 9));
  await page.keyboard.press("Control+k");
  await page.locator("#switcher").waitFor();
  await page.locator("#query").fill("no matching phrase"); await page.locator("#no-results").waitFor();
  await page.locator("#query").fill("newer draft"); assert.equal(await page.locator("#results [role=option]").count(), 1);
  await page.locator("#query").fill("   "); assert.equal(await page.locator("#results [role=option]").count(), 2);
  await page.keyboard.press("Escape"); await page.locator("#switcher").waitFor({ state: "hidden" });
  assert.deepEqual(await page.locator("#prompt").evaluate(node => [node.value, node.selectionStart, node.selectionEnd, document.activeElement === node]), ["Keep this newer draft", 5, 9, true]);
  assert.equal(await page.locator("#file-viewer").isVisible(), true);
  await page.keyboard.press("Control+k"); await page.locator("#query").fill("sapphire OTTER");
  const hit = page.locator("#results [role=option]");
  assert.equal(await hit.count(), 1); assert.match(await hit.textContent(), /Sapphire otter phrase/);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT + "/chat-search-dark.png", scale: "css" });
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT + "/chat-search-light.png", scale: "css" });
    await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  }
  await page.locator("#query").evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
  });
  assert.equal(await page.locator("#switcher").isVisible(), true);
  await page.locator("#query").evaluate(node => node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await page.locator("#query").press("Enter"); await page.locator("#switcher").waitFor({ state: "hidden" });
  await page.waitForFunction(() => {
    const row = [...document.querySelectorAll("#transcript article")].find(node => node.querySelector(".prompt-text")?.textContent === "The matching turn");
    const top = document.querySelector("#transcript").getBoundingClientRect().top;
    return row && row.getBoundingClientRect().top >= top && row.getBoundingClientRect().top < top + 100;
  });
  await page.keyboard.press("Control+f"); await page.locator("#find input").fill("Sapphire");
  await page.waitForFunction(() => document.querySelector("#find output")?.textContent.includes("1"));
  await page.keyboard.press("Escape");
  assert.equal(fixture.exchanges.length, exchanges);
  await desktop.close(); desktop = await launch(); ({ page } = desktop);
  await page.waitForFunction(() => document.querySelectorAll("nav .chat").length === 2 && document.querySelector("#connection")?.textContent === "");
  // A real click restores native keyboard delivery to the hidden restarted window.
  await page.locator("#prompt").click();
  await page.keyboard.press("Control+k");
  await page.locator("#switcher").waitFor().catch(async error => {
    const state = await page.evaluate(() => ({ ready: document.readyState, active: document.activeElement?.id,
      dialogs: [...document.querySelectorAll("dialog[open]")].map(node => node.id),
      popovers: [...document.querySelectorAll(":popover-open")].map(node => node.id),
      chats: document.querySelectorAll("nav .chat").length, connection: document.querySelector("#connection")?.textContent }));
    throw new Error("Restored search did not open: " + JSON.stringify(state), { cause: error });
  });
  await page.locator("#query").fill("sapphire otter");
  await page.locator("#results [role=option]").waitFor();
  assert.equal(await page.locator("#results [role=option]").count(), 1);
  await page.locator("#query").press("Enter"); await page.locator("#switcher").waitFor({ state: "hidden" });
  await page.locator(".answer").getByText("Hello Sapphire otter phrase", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, exchanges);
  await desktop.close(true);
});
