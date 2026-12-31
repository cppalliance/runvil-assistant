import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 45000 };

test("copy one completed turn as Markdown, retry failure and preserve the neighboring turn and draft", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.evaluate(() => {
    window.copies = [];
    navigator.clipboard.writeText = async text => {
      if (window.copyBlocked) throw Error("Clipboard unavailable");
      window.copies.push(text);
    };
  });
  await chooseModel(page);
  const prompt = page.locator("#prompt");
  await page.locator("#source").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("PRIVATE_ATTACHMENT_BODY") });
  await page.locator("#selected").getByText("note.txt", { exact: true }).waitFor();
  await prompt.fill("Explain **this**");
  await prompt.press("Enter");
  const first = page.locator("article").first();
  await first.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(await first.getByRole("button", { name: "Copy turn as Markdown", exact: true }).count(), 0);
  fixture.finish("\n\n```txt\n<literal>\n```");
  const copy = first.locator(".copy-turn");
  await copy.waitFor();
  await prompt.fill("OTHER_PROMPT");
  await prompt.press("Enter");
  const second = page.locator("article").nth(1);
  await second.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" OTHER_ANSWER");
  await second.locator(".answer-actions").waitFor();
  await prompt.fill("Keep this draft");
  await prompt.evaluate(node => node.setSelectionRange(5, 9));
  await page.evaluate(() => { window.copyBlocked = true; });
  await copy.click();
  await copy.getByText("Copy failed", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copies.length), 0);
  await page.evaluate(() => { window.copyBlocked = false; });
  await copy.press("Enter");
  await first.getByRole("button", { name: "Copied", exact: true }).waitFor();
  const markdown = await page.evaluate(() => window.copies.at(-1));
  assert.equal(markdown, "Explain **this**\n\nUser context\n\nAttachments:\n- `note.txt`\n\nHello\n\n```txt\n<literal>\n```\n");
  assert.ok(!markdown.includes("PRIVATE_ATTACHMENT_BODY"));
  assert.ok(!markdown.includes("OTHER_"));
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.deepEqual(await prompt.evaluate(node => [node.selectionStart, node.selectionEnd]), [5, 9]);
  assert.equal(fixture.exchanges.length, 2);
  await first.locator(".answer-actions").getByRole("button", { name: "Copy", exact: true }).click();
  assert.equal(await page.evaluate(() => window.copies.at(-1)), "Hello\n\n```txt\n<literal>\n```");
  await page.setViewportSize({ width: 390, height: 760 });
  await copy.scrollIntoViewIfNeeded();
  assert.ok(await copy.evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; }));
  await desktop.close(true);
});

test("copy an incomplete reply with its original prompt", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
  await chooseModel(page);
  await page.locator("#prompt").fill("A partial turn");
  await page.locator("#prompt").press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" unfinished", undefined, "length");
  const row = page.locator("article");
  await row.getByText(/Incomplete/).first().waitFor();
  await row.getByRole("button", { name: "Copy turn as Markdown", exact: true }).click();
  await row.getByRole("button", { name: "Copied", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copied), "A partial turn\n\nHello unfinished\n");
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
