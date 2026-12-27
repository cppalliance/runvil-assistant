import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session } from "./desktop.mjs";

test("rank bounded passages in one approved project file without sharing its neighbor", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "demo", path: toNamespacedPath(join(profile, "Runvil")) };
  const spacer = "Routine maintenance log. ".repeat(400);
  const guide = "private opening\n" + spacer.repeat(4)
    + "\nThe heron nests near the west pond.\n" + spacer
    + "\nThe heron eats fish.\n" + spacer
    + "\nThe heron migrates.\n" + spacer
    + "\nA heron sighting.\n" + spacer + "private ending";
  await mkdir(project.path);
  await writeFile(join(project.path, "guide.md"), guide);
  await writeFile(join(project.path, "neighbor.md"), "heron private neighbor\n" + spacer.repeat(8));
  const draft = {
    text: "Find the bird sightings in [guide.md](/project/guide.md)",
    project: project.id, model: "openrouter/vendor/fixture",
  };
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    projects: [project], items: [draft], selected: 0,
  }));

  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const search = path => ({ mcpTool: "SearchProjectFile", args: { path, query: "heron" } });
  fixture.requestCommands(
    search("/project/../outside.md"), search("/project/neighbor.md"), search("/project/guide.md"),
  );
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.click();
  await prompt.press("Enter");
  const card = page.getByRole("region", { name: "Passage search approval" });
  await card.getByText(/Project Runvil · \/project\/neighbor\.md/).waitFor();
  assert.equal(await page.getByText("Tool request blocked", { exact: true }).count(), 1);
  const first = fixture.exchanges[0];
  assert.ok(first.tools.some(tool => tool.function.name === "SearchProjectFile"));
  assert.doesNotMatch(JSON.stringify(first.messages), /heron|maintenance|private (opening|ending|neighbor)/i);
  await card.getByRole("button", { name: "Deny" }).click();

  await card.getByText(/Project Runvil · \/project\/guide\.md/).waitFor();
  await card.getByText("heron", { exact: true }).waitFor();
  await card.getByText(/Up to 3 passages of 900 characters each/).waitFor();
  assert.doesNotMatch(await card.innerText(), /maintenance|west pond|private neighbor/);
  assert.equal(fixture.exchanges.length, 1);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-passages.png"), scale: "css" });
  }
  await card.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges[1].messages;
  const replies = messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 3);
  assert.doesNotMatch(JSON.stringify(replies.slice(0, 2)), /Characters \d+–\d+|maintenance|west pond/);
  assert.match(JSON.stringify(replies[1]), /declined/i);
  assert.doesNotMatch(JSON.stringify(messages), /private opening|private ending|private neighbor/);
  assert.ok(!JSON.stringify(messages).includes(basename(profile)));
  const result = replies[2].content;
  const passages = result.split(/\n\n(?=Characters \d+–\d+\n)/);
  assert.equal(passages.length, 3);
  for (const passage of passages) {
    const [range, ...lines] = passage.split("\n");
    assert.match(range, /^Characters \d+–\d+$/);
    const text = lines.join("\n");
    assert.ok(text.length <= 900 && guide.includes(text));
    assert.match(text, /heron/i);
  }

  fixture.finish(" found");
  await page.getByText("Hello found", { exact: true }).waitFor();
  await page.getByText(/^Worked for /).click();
  await page.getByText("Searched files", { exact: true }).click();
  await page.getByText("SearchProjectFile · heron", { exact: true }).click();
  assert.equal(await page.locator(".passages pre:visible").textContent(), result);

  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  await page.getByRole("button", { name: "Current chat options" }).click();
  await page.getByRole("menuitem", { name: "Copy as Markdown", exact: true }).click();
  await page.getByText("Copied conversation as Markdown", { exact: true }).waitFor();
  const copied = await page.evaluate(() => window.copied);
  assert.deepEqual(copied.match(/^- .*SearchProjectFile .*$/gm), [
    "- Declined SearchProjectFile `heron` in `/project/neighbor.md`",
    "- SearchProjectFile `heron` in `/project/guide.md`",
  ]);
  assert.doesNotMatch(copied, /outside\.md|private neighbor|maintenance|west pond/);
  await desktop.close(true);
});
