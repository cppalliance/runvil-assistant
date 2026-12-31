import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { session } from "../desktop.mjs";

test("switch a Markdown attachment between inert rich text and exact source by chat", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  await editor.fill("Review these notes");
  const markdown = [
    "# Release notes", "", "This is **important**.", "",
    "| Test | Result |", "|---|---|", "| Preview | Ready |", "",
    "```rust", "fn main() {}", "```", "",
    '<img src="https://example.invalid/not-loaded">', "",
    "![diagram](https://example.invalid/diagram)", "",
    "[Documentation](https://example.invalid/guide)", "",
  ].join("\r\n");
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  const attach = (...files) => page.locator("#source").setInputFiles(files);
  const open = name => page.getByRole("button", { name: "Open file " + name, exact: true }).click();
  await attach(file("notes.MD", markdown), file("also.mdown", "# Second"),
    file("big.md", "# Larger\n" + "π".repeat(32768)));
  await open("notes.MD");
  const panel = page.locator("#file-viewer");
  const preview = panel.locator(".file-preview");
  const source = panel.locator(".file-source");
  const menu = panel.getByRole("button", { name: "File viewer options" });
  const rich = panel.getByRole("menuitemcheckbox", { name: /Rich preview/ });
  const wrap = panel.getByRole("menuitemcheckbox", { name: /Word wrap/ });
  await preview.getByRole("heading", { name: "Release notes" }).waitFor();
  assert.ok(await source.isHidden());
  assert.equal(await preview.locator("strong").textContent(), "important");
  assert.equal(await preview.locator("table td").last().textContent(), "Ready");
  assert.equal(await preview.locator("pre code").textContent(), "fn main() {}");
  assert.equal(await preview.locator("script, img, a, iframe").count(), 0);
  assert.match(await preview.textContent(), /<img src=/);
  await menu.click();
  assert.equal(await rich.getAttribute("aria-checked"), "true");
  assert.ok(await wrap.isHidden());
  await panel.getByRole("menuitem", { name: "Copy file contents" }).click();
  assert.equal(await page.evaluate(() => window.copied), markdown);
  await menu.press("Enter");
  await page.keyboard.press("ArrowDown");
  assert.ok(await rich.evaluate(node => document.activeElement === node));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../rich-preview.png"), scale: "css" });
  }
  await page.keyboard.press("Enter");
  assert.ok(await source.isVisible());
  assert.equal(await source.textContent(), markdown);
  assert.equal(await preview.locator("*").count(), 0);
  await open("also.mdown");
  assert.equal(await source.textContent(), "# Second");
  await menu.click();
  assert.equal(await rich.getAttribute("aria-checked"), "false");
  assert.ok(await wrap.isVisible());
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+n");
  await editor.fill("Independent chat");
  await attach(file("sample.mdx", "# New document"));
  await open("sample.mdx");
  await preview.getByRole("heading", { name: "New document" }).waitFor();
  await page.getByRole("button", { name: "Review these notes", exact: true }).click();
  await open("notes.MD");
  assert.ok(await source.isVisible());
  await menu.click();
  await rich.click();
  await preview.waitFor();
  await open("big.md");
  assert.ok(await source.isVisible());
  await menu.click();
  assert.ok(await rich.isHidden());
  assert.ok(await wrap.isVisible());
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  assert.equal(await panel.getByRole("tab", { name: "big.md", exact: true }).count(), 0);
  assert.ok(await panel.isVisible());
  await page.keyboard.press("Control+Alt+b");
  assert.ok(await panel.isHidden());
  assert.equal(await editor.inputValue(), "Review these notes");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
