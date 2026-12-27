import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

test("rank passages only in the approved attachment and show the returned text", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await chooseModel(page);
  const file = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  const spacer = "Routine maintenance log. ".repeat(400);
  const source = "private opening\n" + spacer.repeat(4)
    + "\nThe heron nests near the west pond.\n" + spacer
    + "\nThe heron eats fish.\n" + spacer
    + "\nThe heron migrates.\n" + spacer
    + "\nA heron sighting.\n" + spacer + "private ending";
  await page.locator("#source").setInputFiles([
    file("notes.txt", source), file("other.txt", "heron private neighbor\n" + spacer.repeat(7)),
  ]);
  await page.locator("#selected").getByText("On request").nth(1).waitFor();
  const search = { path: "/notes.txt", query: "heron" };
  fixture.requestCommands(
    { ...search, index: "another" },
    { ...search, path: "/other.txt" },
    search,
    { ...search, query: "nonexistentword" },
  );
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Where does the bird nest?");
  await prompt.press("Enter");
  const card = page.getByRole("region", { name: "Passage search approval" });
  await card.getByText(/In-memory file only · \/other.txt/).waitFor();
  const first = fixture.exchanges[0];
  assert.deepEqual(first.tools.map(t => t.function.name), ["Shell", "Read", "Grep", "SearchAttachment"]);
  const schema = first.tools.at(-1).function.parameters;
  assert.deepEqual(schema.required, ["path", "query"]);
  assert.equal(schema.additionalProperties, false);
  assert.doesNotMatch(JSON.stringify(first.messages), /heron|private|maintenance/i);
  assert.equal(await page.getByText("Tool request blocked", { exact: true }).count(), 1);
  await card.getByRole("button", { name: "Deny" }).click();
  await card.getByText(/In-memory file only · \/notes.txt/).waitFor();
  await card.getByText("heron", { exact: true }).waitFor();
  await card.getByText(/Up to 3 passages of 900 characters each/).waitFor();
  assert.doesNotMatch(await card.innerText(), /pond|maintenance|neighbor/);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../passage-approval.png"), scale: "css" });
  }
  await card.getByRole("button", { name: "Allow once" }).click();
  await card.getByText("nonexistentword", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges.at(-1).messages;
  assert.match(JSON.stringify(messages.at(-4)), /exact attachment path/);
  assert.match(JSON.stringify(messages.at(-3)), /declined this passage search/);
  const result = messages.at(-2).content;
  assert.equal(typeof result, "string");
  assert.equal(result.match(/Characters \d+–\d+/g)?.length, 3);
  assert.match(result, /heron/i);
  assert.doesNotMatch(JSON.stringify(messages), /private opening|private ending|private neighbor/);
  assert.match(JSON.stringify(messages.at(-1)), /No matching passages/);
  fixture.finish(" found");
  await page.getByText("Hello found", { exact: true }).waitFor();
  await page.getByText(/Worked for/).click();
  await page.getByText("Searched files 2 times", { exact: true }).click();
  await page.getByText("SearchAttachment · heron", { exact: true }).click();
  const output = page.locator(".passages pre:visible");
  assert.equal(await output.textContent(), result);
  assert.ok(await output.evaluate(node => node.scrollWidth <= node.clientWidth));
  await page.getByText("SearchAttachment · nonexistentword", { exact: true }).click();
  await page.getByText("No matching passages.", { exact: true }).waitFor();
  await desktop.close(true);
});

test("passage failures explain changes to temporary copies before a separately approved Read", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await chooseModel(page);
  const cases = [
    ["/notes.txt", "heron", "The temporary attachment copy is missing. Check whether Shell moved or removed it."],
    ["/large.txt", "crane", "Passage search is limited to 1 MiB. For text files, try Grep or Read with a line range."],
    ["/binary.txt", "tern", "Passage search requires UTF-8 text without NUL bytes. Choose a text file."],
  ];
  await page.locator("#source").setInputFiles(cases.map(([path, query]) => ({
    name: path.slice(1), mimeType: "text/plain",
    buffer: Buffer.from("private-" + query + "\n" + "hidden tail ".repeat(6000)),
  })));
  await page.locator("#selected").getByText("On request").nth(2).waitFor();

  // Each copy starts around 72 KiB. Growing the last one pads it with NUL bytes.
  const command = "mv /notes.txt /renamed.txt && truncate -s 1048577 /large.txt && truncate -s 100000 /binary.txt && exit 9";
  fixture.requestCommands(command, ...cases.map(([path, query]) => ({ path, query })));
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Search the copies after the command.");
  await prompt.press("Enter");
  const log = page.getByRole("log");
  const shell = log.getByRole("region", { name: "Command approval" });
  await shell.getByText(command, { exact: true }).waitFor();
  fixture.requestCommands({ path: "/renamed.txt", offset: 1, limit: 1 });
  await shell.getByRole("button", { name: "Allow once" }).click();
  const search = log.getByRole("region", { name: "Passage search approval" });
  for (const [path, query] of cases) {
    await search.getByText(query, { exact: true }).waitFor();
    await search.getByText("In-memory file only · " + path).waitFor();
    await search.getByRole("button", { name: "Allow once" }).click();
  }
  const read = log.getByRole("region", { name: "File read approval" });
  await read.getByText("/renamed.txt", { exact: true }).waitFor();
  await read.getByText(/Offset 1 · Limit 1/).waitFor();
  assert.equal(fixture.exchanges.length, 2);
  const retry = fixture.exchanges[1].messages;
  assert.doesNotMatch(JSON.stringify(retry), /private-|hidden tail/);
  const [shellReply, ...errors] = retry.filter(m => m.role === "tool");
  assert.match(shellReply.content, /^Exit code: 9/);
  assert.deepEqual(errors.map(m => JSON.parse(m.content)), cases.map(([, , error]) => ({ error })));

  await read.getByRole("button", { name: "Allow once" }).click();
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 3);
  const messages = fixture.exchanges[2].messages;
  assert.equal(messages.at(-1).content, "private-heron\n... 1 line not shown ...");
  assert.doesNotMatch(JSON.stringify(messages), /private-crane|private-tern|hidden tail/);
  fixture.finish(" recovered");
  await log.getByText("Hello recovered", { exact: true }).waitFor();
  await log.getByText(/^Worked for /).click();
  for (const [, query, error] of cases) {
    await log.getByText("SearchAttachment failed · " + query, { exact: true }).click();
    await log.getByText(error, { exact: true }).waitFor();
  }
  await desktop.close(true);
});
