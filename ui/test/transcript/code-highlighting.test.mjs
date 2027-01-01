import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("highlighted code stays inert and exact through copy, wrap, Files and bounded reading", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  await page.locator("#prompt").fill("Show a highlighted example");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const article = page.locator("article").last(), answer = article.locator(".answer");
  await answer.getByText("Hello", { exact: true }).waitFor();
  const value = '// Exact source, including whitespace\nconst sample = { property: true, count: 42 };\n'
    + 'function greet() { return "<img src=x onerror=run()>雪"; }\n'
    + '\tconsole.log(sample);  \n'.repeat(45) + '// ' + 'long_identifier_'.repeat(45);
  fixture.preview("\n\n```javascript\n" + value);
  const snippet = answer.locator(".snippet").first(), code = snippet.locator("code"), pre = snippet.locator("pre");
  await page.waitForFunction(() => document.querySelector(".answer .snippet code")?.textContent.includes("long_identifier_"));
  assert.equal(await code.textContent(), value);
  assert.equal(await code.locator("*").count(), 0);
  assert.equal(await snippet.getByRole("button").count(), 0);
  fixture.finish("\n```\n\n```unknown\n<script>literal()</script>\n```");
  await article.locator(".answer-actions").waitFor();
  await code.locator(".syntax-2").first().waitFor();
  assert.equal(await code.textContent(), value);
  assert.equal(await code.locator("img,script,a,iframe").count(), 0);
  const plain = answer.locator(".snippet").nth(1).locator("code");
  assert.equal(await plain.textContent(), "<script>literal()</script>");
  assert.equal(await plain.locator("*").count(), 0);
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.highlightCopy = text; }; });
  await snippet.getByRole("button", { name: "Copy code", exact: true }).click();
  assert.equal(await page.evaluate(() => window.highlightCopy), value);
  await snippet.getByRole("button", { name: "View code in Files", exact: true }).click();
  const panel = page.locator("#file-viewer");
  assert.equal(await panel.locator("#file-source").textContent(), value);
  assert.equal(await panel.locator("#file-source *").count(), 0);
  await panel.getByRole("button", { name: "Close tab", exact: true }).click();
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await snippet.scrollIntoViewIfNeeded();
      await pre.evaluate(node => { node.scrollTop = 0; node.scrollLeft = 0; });
      const geometry = await snippet.evaluate(node => {
        const pre = node.querySelector("pre"), style = getComputedStyle(node);
        return { radius: style.borderRadius, width: node.clientWidth, height: pre.getBoundingClientRect().height,
          scroll: pre.scrollHeight > pre.clientHeight, colors: [...node.querySelectorAll('[class^="syntax-"]')].map(span => getComputedStyle(span).color) };
      });
      assert.equal(geometry.radius, "8px");
      assert.ok(Math.abs(geometry.height - geometry.width * 0.5625) < 2);
      assert.ok(geometry.scroll);
      assert.ok(new Set(geometry.colors).size >= 5);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `code-highlighting-${theme}-${width}.png`), scale: "css" });
      await pre.focus(); await pre.press("ArrowDown");
      await page.waitForFunction(() => document.querySelector(".answer .snippet pre").scrollTop > 0);
      await snippet.getByRole("button", { name: "Enable word wrap", exact: true }).click();
      assert.equal(await pre.evaluate(node => getComputedStyle(node).whiteSpace), "pre-wrap");
      assert.equal(await code.textContent(), value);
      await snippet.getByRole("button", { name: "Disable word wrap", exact: true }).click();
    }
  }
  await page.emulateMedia({ media: "print" });
  assert.equal(await pre.evaluate(node => getComputedStyle(node).maxBlockSize), "none");
  await page.emulateMedia({ media: "screen" });
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
