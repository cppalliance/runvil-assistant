import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("plugin validation reports its own error before a corrected permission request", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  await page.locator("#source").setInputFiles({
    name: "report\u202e.txt", mimeType: "text/plain", buffer: Buffer.from("never shared"),
  });
  await page.getByText(/Choose a file without control/).waitFor();
  assert.equal(fixture.exchanges.length, 0);
  await page.locator("#selected").getByRole("button", { name: "Dismiss" }).click();
  await page.locator("#source").setInputFiles({
    name: "source.txt", mimeType: "text/plain",
    buffer: Buffer.from("private row one\napproved second row\n" + "not selected\n".repeat(5200)),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  fixture.requestTools(
    { name: "Read", args: { path: "", offset: 2, limit: 1 } },
    { name: "Read", args: { path: "/source.txt", offset: 2, limit: 1 } },
  );
  await prompt.fill("Read just the second line.");
  await prompt.press("Enter");
  const card = page.getByRole("region", { name: "Permission requested · Read" });
  await card.getByText("/source.txt", { exact: true }).waitFor();
  assert.equal(await card.locator("dd").nth(3).textContent(), "2");
  assert.equal(await card.locator("dd").last().textContent(), "1");
  assert.equal(fixture.exchanges.length, 1);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /private row one|approved second row/);
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const replies = fixture.exchanges[1].messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 2);
  assert.match(replies[0].content, /path.*empty|empty.*path/i);
  assert.doesNotMatch(replies[0].content, /private row one|approved second row/);
  assert.match(replies[1].content, /approved second row/);
  assert.doesNotMatch(replies[1].content, /private row one|not selected/);
  fixture.finish(" corrected");
  await page.getByText("Hello corrected", { exact: true }).waitFor();
  assert.equal(await card.count(), 0);
  assert.equal(await prompt.inputValue(), "");
  await desktop.close(true);
});
