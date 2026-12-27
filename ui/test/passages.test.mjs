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
