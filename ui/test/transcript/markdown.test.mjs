import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("copy the selected conversation with public activity and original Markdown only", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.evaluate(() => {
    window.copies = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(text) {
        if (window.blocked) throw new Error("Permission denied");
        window.copies.push(text);
      } },
    });
  });
  const prompt = page.getByRole("textbox", { name: "Message" });
  const current = page.getByRole("button", { name: "Current chat options" });
  const menu = page.getByRole("menuitem", { name: "Copy as Markdown", exact: true });
  const notice = page.getByText("Copied conversation as Markdown", { exact: true });
  const copies = () => page.evaluate(() => window.copies);
  const chat = page.getByRole("button", { name: "Check #1", exact: true });
  await prompt.fill("Check #1\nLine two");
  await chat.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).waitFor();
  assert.ok(await menu.isHidden());
  await page.keyboard.press("Escape");
  await chooseModel(page);
  await page.locator("#source").setInputFiles({
    name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("private file text"),
  });
  await page.locator("#selected").getByText("report.txt", { exact: true }).waitFor();
  fixture.announce("Checking **one** file.", { path: "/report.txt" }, { path: "/ignored.txt" });
  await prompt.press("Enter");
  await page.getByText("/report.txt", { exact: true }).waitFor();
  await current.click();
  await page.getByRole("menuitem", { name: "Rename" }).waitFor();
  assert.ok(await menu.isHidden());
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Allow once" }).click();
  await page.getByText("/ignored.txt", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  const answer = page.locator(".answer").last();
  await answer.getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" **example**\n\n~~~rust\nlet a = 1;\n~~~");
  await answer.locator("strong").waitFor();
  await prompt.fill("Next question");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" *again*");
  await answer.locator("em").waitFor();
  await prompt.fill("Unsent text");

  await current.click();
  await menu.click();
  await notice.waitFor();
  const [first] = await copies();
  assert.ok(first.startsWith("# Check \\#1\n\nCheck #1\nLine two\n\n"));
  assert.match(first, /Attachments:\n- `report.txt`/);
  assert.match(first, /<details><summary>3 previous messages<\/summary>\n\nChecking \*\*one\*\* file\./);
  assert.match(first, /`Read` `\/report.txt`/);
  assert.match(first, /Declined `Read` `\/ignored.txt`/);
  assert.ok(first.endsWith("</details>\n\nHello **example**\n\n~~~rust\nlet a = 1;\n~~~\n\nNext question\n\nHello *again*\n"));
  assert.doesNotMatch(first, /Unsent text|private file text|Worked for|Copy code/);
  await page.keyboard.press("Control+n");
  await prompt.fill("A different draft");
  await page.evaluate(() => { window.blocked = true; });
  await chat.click({ button: "right" });
  await menu.press("m");
  await page.getByText("Failed to copy conversation as Markdown", { exact: true }).waitFor();
  assert.deepEqual(await copies(), [first]);
  await page.evaluate(() => { window.blocked = false; });
  await chat.click({ button: "right" });
  await menu.press("m");
  await notice.waitFor();
  assert.deepEqual(await copies(), [first, first]);
  assert.equal(await prompt.inputValue(), "A different draft");
  assert.equal(fixture.exchanges.length, 3);
  await desktop.close(true);
});
