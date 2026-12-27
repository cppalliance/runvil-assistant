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
  await selected.locator(".file").filter({ hasText: "first.txt" }).getByRole("button", { name: "Remove attachment" }).click();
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
  const report = "sensitive raw line\nstart EVENT-1049\ntrailing raw line\n" + "filler\n".repeat(10500);
  await source.setInputFiles(file("report.txt", report));
  await limited.waitFor();
  fixture.requestCommands(
    { path: "/report.txt", pattern: "event-", "-i": true, head_limit: 1 },
    { path: "/report.txt", pattern: "raw" },
  );
  await prompt.fill("Find the event");
  await prompt.press("Enter");
  await approval.getByText("event-", { exact: true }).waitFor();
  await approval.getByText(/Grep · In-memory file only · \/report.txt.*-i=true.*head_limit=1/).waitFor();
  await approval.getByText(/Only this temporary file.*sent to the model/).waitFor();
  assert.doesNotMatch(await approval.textContent(), /Project|subfolders|EVENT-1049/);
  const request = fixture.exchanges.at(-1);
  const grep = request.tools.find(tool => tool.function.name === "Grep").function;
  assert.ok(grep.parameters.required.includes("path"));
  assert.match(grep.description, /exact temporary path/);
  assert.doesNotMatch(JSON.stringify(request.messages), /EVENT-1049|sensitive raw/);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../file-search.png"), scale: "css" });
  }
  await approval.getByRole("button", { name: "Allow once" }).click();
  await approval.getByText("raw", { exact: true }).waitFor();
  await approval.getByRole("button", { name: "Deny" }).click();
  const turn = page.locator("article").last();
  await turn.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const searched = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(searched.at(-2)), /2:start EVENT-1049/);
  assert.match(JSON.stringify(searched.at(-1)), /declined this content search/);
  assert.doesNotMatch(JSON.stringify(searched), /sensitive raw|trailing raw|filler/);
  fixture.finish(" from a single match.");
  await turn.getByText(/Worked for/).click();
  await turn.getByText("Searched files", { exact: true }).click();
  await turn.getByText("Declined · raw in /report.txt", { exact: true }).waitFor();
  await turn.getByText("Grep · event- in /report.txt", { exact: true }).click();
  await turn.locator(".output").getByText(/2:start EVENT-1049/).waitFor();
  await desktop.close(true);
});
