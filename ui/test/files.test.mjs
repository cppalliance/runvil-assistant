import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

test("large files supply only approved lines and remain on request after removing another file", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const source = page.locator("#source");
  const selected = page.locator("#selected");
  const limited = selected.getByText("On request", { exact: true });
  const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  const large = "hidden first line\nselected row 2\n" + "private data\n".repeat(8000);
  await source.setInputFiles([
    file("first.txt", "a".repeat(65536)), file("keep.txt", "must remain private"), file("large.txt", large),
  ]);
  await selected.getByText("large.txt", { exact: true }).waitFor();
  assert.equal(await limited.count(), 2);
  await selected.locator(".file").filter({ hasText: "first.txt" }).getByRole("button").click();
  assert.equal(await limited.count(), 2);
  await source.setInputFiles(file("inline.txt", "include this short file"));
  await selected.getByText("inline.txt", { exact: true }).waitFor();
  assert.equal(await limited.count(), 2);
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("What is on the second line?");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../large-files.png"), scale: "css" });
  }
  fixture.requestCommands(
    { path: "/large.txt", offset: 2, limit: 1 },
    { path: "/keep.txt" }, "cat /large.txt",
  );
  await prompt.press("Enter");
  const approval = page.locator(".approval");
  await approval.getByText("/large.txt", { exact: true }).waitFor();
  await approval.getByText(/Offset 2 · Limit 1.*sent to the model/).waitFor();
  assert.equal(await page.locator(".question").getByText("On request", { exact: true }).count(), 2);
  const input = JSON.stringify(fixture.exchanges[0].messages);
  assert.match(input, /Available this turn at \/large\.txt/);
  assert.match(input, /Available this turn at \/keep\.txt/);
  assert.match(input, /include this short file/);
  assert.doesNotMatch(input, /selected row|hidden first|private|first\.txt/);
  await approval.getByRole("button", { name: "Allow once" }).click();
  await approval.getByText("/keep.txt", { exact: true }).waitFor();
  await approval.getByRole("button", { name: "Deny" }).click();
  await approval.getByText("cat /large.txt", { exact: true }).waitFor();
  await approval.getByText(/File copy \/large\.txt.*share command output/).waitFor();
  await approval.getByRole("button", { name: "Deny" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges[1].messages;
  assert.match(JSON.stringify(messages.at(-3)), /selected row 2/);
  assert.match(JSON.stringify(messages.at(-2)), /declined this file read/);
  assert.match(JSON.stringify(messages.at(-1)), /declined/);
  assert.doesNotMatch(JSON.stringify(messages), /hidden first|private data|must remain private/);
  fixture.finish(" from one line");
  await page.getByText("Hello from one line", { exact: true }).waitFor();
  await desktop.close(true);
});
