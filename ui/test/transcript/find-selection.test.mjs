import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

async function selectText(root, value) {
  await root.click({ position: { x: 12, y: 10 } });
  await root.evaluate((element, query) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
    const text = nodes.map(node => node.data).join(""), start = text.indexOf(query), end = start + query.length;
    if (start < 0) throw Error("Missing selection text");
    const range = new Range(); let at = 0;
    for (const node of nodes) {
      if (start >= at && start < at + node.length) range.setStart(node, start - at);
      if (end > at && end <= at + node.length) { range.setEnd(node, end - at); break; }
      at += node.length;
    }
    getSelection().removeAllRanges(); getSelection().addRange(range);
  }, value);
}

test("Find starts from visible selected text and keeps remembered queries isolated from drafts and other panes", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 }); await chooseModel(page);
  const editor = page.locator("#prompt"), bar = page.locator("#find"), input = bar.locator("input");
  const quote = page.locator("#add-quote"), count = bar.locator("output");
  await editor.fill("Explain symbols"); await editor.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" A **visible** name appears. visible name again.");
  const answer = page.locator(".answer p").last();
  await answer.getByText(/visible name again/).waitFor();
  await editor.fill("Private next draft");
  await selectText(answer, "visible name"); await quote.waitFor();
  await page.keyboard.press("Control+f");
  await input.waitFor(); assert.equal(await input.inputValue(), "visible name");
  assert.equal(await count.textContent(), "1 / 2 results"); assert.ok(await quote.isHidden());
  assert.equal(await editor.inputValue(), "Private next draft");
  await input.press("Escape");
  await editor.evaluate(node => node.setSelectionRange(0, 7));
  await editor.press("Control+f"); assert.equal(await input.inputValue(), "visible name");
  await input.press("Escape");
  const text = "call(x) callXx call(x)\nnext line\n" + "x".repeat(513);
  await page.locator("#source").setInputFiles({ name: "code.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Open file code.txt", exact: true }).click();
  const source = page.locator("#file-source");
  await selectText(source, "call(x)"); await quote.waitFor(); await page.keyboard.press("Control+f");
  assert.equal(await input.inputValue(), "call(x)"); assert.equal(await count.textContent(), "1 / 2 results");
  await input.press("Escape");
  for (const invalid of ["next line\n", "x".repeat(513)]) {
    await selectText(source, invalid); await quote.waitFor(); await page.keyboard.press("Control+f");
    assert.equal(await input.inputValue(), "call(x)", "An ineligible selection leaves the file query unchanged");
    await input.press("Escape");
  }
  await selectText(source, "next line"); await quote.waitFor();
  await editor.focus(); await editor.press("Control+f");
  assert.equal(await input.getAttribute("aria-label"), "Find in chat");
  assert.equal(await input.inputValue(), "visible name");
  await input.press("Escape");
  await source.focus(); await page.evaluate(() => getSelection().removeAllRanges());
  await source.press("Control+f"); assert.equal(await input.inputValue(), "call(x)");
  await input.press("Escape");
  assert.equal(fixture.exchanges.length, 1); assert.equal(await editor.inputValue(), "Private next draft");
  await desktop.close(true);
});

test("hidden or control-bearing ranges cannot seed Find even when visible text shares the selection", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await chooseModel(page); const editor = page.locator("#prompt");
  await editor.fill("Search owner"); await editor.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" public text"); const answer = page.locator(".answer p").last();
  await answer.getByText("Hello public text", { exact: true }).waitFor();
  await editor.press("Control+f"); const input = page.locator("#find input");
  await input.fill("public"); await input.press("Escape");
  for (const kind of ["hidden", "control"]) {
    await answer.click();
    await answer.evaluate((node, kind) => {
      const extra = document.createElement(kind === "control" ? "button" : "span");
      extra.textContent = "Excluded"; if (kind === "hidden") extra.hidden = true;
      node.append(extra, document.createTextNode(" Tail"));
      const range = new Range(); range.selectNodeContents(node);
      getSelection().removeAllRanges(); getSelection().addRange(range);
    }, kind);
    await page.keyboard.press("Control+f"); await input.waitFor();
    assert.equal(await input.inputValue(), "public"); await input.press("Escape");
    await answer.evaluate(node => { node.lastChild.remove(); node.lastChild.remove(); });
  }
  assert.equal(fixture.exchanges.length, 1); await desktop.close(true);
});
