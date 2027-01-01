import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("Markdown hierarchy, read-only tasks, and bounded tables remain readable in both themes and widths", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await page.evaluate(async () => {
    const original = window.fetch;
    let saves = 0;
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname === "ipc.localhost" && decodeURIComponent(url.pathname) === "/save_text_copy") {
        saves++;
        return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), {
          headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
        }));
      }
      return original(resource, request);
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null });
    if (saves !== 1) throw Error("Save interception failed");
  });
  await chooseModel(page);
  const prompt = "Review the deployment checklist and this long identifier: " + "unbroken_identifier_".repeat(8);
  await page.locator("#prompt").fill(prompt);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const article = page.locator("article").last(), answer = article.locator(".answer");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const first = "\n\n# Release guide\n\n## Readiness\n\n### Review\n\n#### Detail\n\n##### Note\n\n###### Footnote\n\n- [";
  fixture.preview(first);
  await answer.getByRole("heading", { name: "Release guide" }).waitFor();
  assert.equal(await answer.getByRole("checkbox").count(), 0);
  const inline = "a_long_identifier_that_wraps_without_losing_its_original_characters";
  const rest = "x] **Build** passed\n- [ ] Review `" + inline + "`\n  - [X] Nested task\n- Ordinary list item\n\n"
    + "> Confirm the rollout before proceeding.\n\n"
    + "| Service | Environment | Owner | Status | Region | Detail |\n| --- | --- | --- | --- | --- | --- |\n"
    + Array.from({ length: 35 }, (_, i) => `| Service ${i} | Staging | Platform | Ready | West | Review ${i} |`).join("\n");
  fixture.finish(rest);
  await article.locator(".answer-actions").waitFor();
  const checkboxes = answer.getByRole("checkbox");
  assert.equal(await checkboxes.count(), 3);
  assert.deepEqual(await checkboxes.evaluateAll(nodes => nodes.map(node => [node.checked, node.disabled])), [[true, true], [false, true], [true, true]]);
  assert.equal(await checkboxes.nth(1).evaluate(node => { node.click(); return node.checked; }), false);
  assert.equal(await answer.locator(":scope > ul > li").count(), 3);
  const fontSizes = await answer.getByRole("heading").evaluateAll(nodes => nodes.map(node => parseFloat(getComputedStyle(node).fontSize)));
  assert.deepEqual(fontSizes, [21, 17.5, 15.75, 14, 14, 14]);
  assert.equal(await answer.locator(".task-content code").textContent(), inline);
  assert.ok(Math.abs(await answer.locator(".task-content code").evaluate(node => parseFloat(getComputedStyle(node).fontSize)) - 12.88) < 0.02);
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.typographyCopy = text; }; });
  await article.getByRole("button", { name: "Copy", exact: true }).click();
  assert.equal(await page.evaluate(() => window.typographyCopy), "Hello" + first + rest);
  const reader = answer.getByRole("region", { name: "Scrollable table" });
  const screenshot = async name => {
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), scale: "css" });
  };
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator("#transcript").evaluate(node => { node.scrollTop = 0; });
      const bubble = await article.locator(".user-message").boundingBox(), column = await article.boundingBox();
      assert.ok(bubble.width <= column.width * 0.7 + 1);
      assert.ok(Math.abs(bubble.x + bubble.width - column.x - column.width) <= 1);
      assert.equal(await article.locator(".question").evaluate(node => getComputedStyle(node).borderRadius), "22px");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await screenshot(`markdown-typography-${theme}-${width}`);
      await reader.scrollIntoViewIfNeeded();
      await reader.evaluate(node => { node.scrollTop = 160; });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      const geometry = await reader.evaluate(node => ({
        readerTop: node.getBoundingClientRect().top, headerTop: node.querySelector("thead").getBoundingClientRect().top,
        top: node.scrollTop, height: node.clientHeight, full: node.scrollHeight,
        width: node.clientWidth, fullWidth: node.scrollWidth,
      }));
      assert.equal(geometry.top, 160);
      assert.ok(geometry.full > geometry.height);
      assert.ok(Math.abs(geometry.headerTop - geometry.readerTop) <= 1, "Column headers stay visible inside the table reader");
      if (width === 390) assert.ok(geometry.fullWidth > geometry.width);
      await reader.focus();
      await reader.evaluate(node => {
        window.typographyScrollEnded = false;
        const ended = () => {
          if (node.scrollTop <= 160) return;
          window.typographyScrollEnded = true;
          node.removeEventListener("scrollend", ended);
        };
        node.addEventListener("scrollend", ended);
      });
      await reader.press("ArrowDown");
      await page.waitForFunction(() => document.querySelector(".table-scroll").scrollTop > 160);
      // Finish the native keyboard scroll before the next viewport changes its layout.
      await page.waitForFunction(() => window.typographyScrollEnded, undefined, { timeout: 3000 });
      await screenshot(`markdown-typography-table-${theme}-${width}`);
    }
  }
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
