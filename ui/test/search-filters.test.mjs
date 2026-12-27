import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session } from "./desktop.mjs";

test("ListDir shows separate exclusions and literal commas before a decision and in history", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { id: "demo", name: "Runvil", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  for (const file of ["visible.md", "private.csv", "hidden.txt", "two  spaces"]) {
    await writeFile(join(project.path, file), "private text");
  }
  const draft = { text: "Show public names", project: project.id, model: "openrouter/vendor/fixture" };
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    projects: [project], items: [draft], selected: 0,
  }));
  const desktop = await launch();
  const { page } = desktop;
  const split = ["*.csv", "*.txt", "two  spaces"];
  const joined = [split.join(", "), "check\u200b.txt\u{e0061}"];
  fixture.requestCommands(...[[""], split, joined].map(ignore_globs => ({ target_directory: "/project", ignore_globs })));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const card = page.getByRole("region", { name: "Directory listing approval" });
  const labels = ['Exclude ["*.csv","*.txt","two  spaces"]', 'Exclude ["*.csv, *.txt, two  spaces","check\\u200b.txt\\udb40\\udc61"]'];
  for (const [i, decision] of ["Allow once", "Deny"].entries()) {
    await card.getByText(labels[i]).waitFor();
    assert.ok((await card.locator("p").innerText()).includes(labels[i]));
    await card.getByRole("button", { name: decision, exact: true }).click();
  }
  const log = page.getByRole("log");
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const replies = fixture.exchanges.at(-1).messages.filter(m => m.role === "tool");
  const listing = fixture.exchanges[0].tools.find(t => t.function.name === "ListDir");
  const hint = listing.function.parameters.properties.ignore_globs.description;
  assert.match(hint, /one nonempty pattern per array entry.*Commas are literal/);
  assert.equal(JSON.parse(replies[0].content).error, hint);
  assert.equal(replies[1].content, "/project/\n  - visible.md");
  assert.match(replies[2].content, /declined this directory listing/);
  fixture.finish(" listed");
  await log.getByText(/^Worked for /).click();
  await log.getByText("Listed files", { exact: true }).click();
  for (const [i, label] of ["ListDir", "Declined"].entries()) {
    const summary = log.getByText(label + " · /project", { exact: true });
    await summary.click();
    assert.ok((await summary.locator("..").locator("p").innerText()).includes(labels[i]));
  }
  await desktop.close(true);
});

test("Grep rejects filters on single files and applies both filters to a project directory", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { id: "demo", name: "Runvil", path: toNamespacedPath(join(profile, "Runvil")) };
  await mkdir(project.path);
  // All three files match the pattern. Only guide.rs matches both filters.
  await writeFile(join(project.path, "guide.rs"), "heron in the reeds\n");
  await writeFile(join(project.path, "guide.txt"), "heron private notes\n");
  await writeFile(join(project.path, "other.rs"), "heron private source\n");
  const draft = { text: "Find the heron", project: project.id, model: "openrouter/vendor/fixture" };
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify({
    projects: [project], items: [draft], selected: 0,
  }));

  const desktop = await launch();
  const { page } = desktop;
  const log = page.getByRole("log");
  await page.locator("#source").setInputFiles({
    name: "sample.txt", mimeType: "text/plain",
    buffer: Buffer.from("heron private attachment\n" + "filler\n".repeat(10000)),
  });
  await page.locator("#selected").getByText("On request", { exact: true }).waitFor();
  const grep = { pattern: "heron", output_mode: "content" };
  const glob = "*guide*";
  const type = "rust";
  fixture.requestCommands(
    { ...grep, path: "/sample.txt", glob },
    { ...grep, path: "/sample.txt", type },
    { ...grep, path: "/project/guide.txt", type },
    { ...grep, path: "/project/other.rs", glob },
    { ...grep, path: "/project", glob, type },
  );
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.click();
  await prompt.press("Enter");

  // Attachments are known files. Project paths can be checked only after approval.
  const card = page.getByRole("region", { name: "Content search approval" });
  const allow = card.getByRole("button", { name: "Allow once" });
  await card.getByText(/Project Runvil · \/project\/guide\.txt/).waitFor();
  assert.equal(await log.getByText("Tool request blocked", { exact: true }).count(), 2);
  const initial = JSON.stringify(fixture.exchanges[0].messages);
  assert.match(initial, /Available this turn at \/sample\.txt/);
  assert.doesNotMatch(initial, /heron private|heron in the reeds/);
  await card.getByText(/type="rust"/).waitFor();
  await card.getByText(/File filters require a folder/).waitFor();
  await allow.click();
  await card.getByText(/Project Runvil · \/project\/other\.rs/).waitFor();
  await card.getByText(/glob="\*guide\*"/).waitFor();
  await card.getByText(/File filters require a folder/).waitFor();
  await allow.click();
  await card.getByText(/Project Runvil · \/project ·/).waitFor();
  await card.getByText(/glob="\*guide\*"/).waitFor();
  await card.getByText(/type="rust"/).waitFor();
  await card.getByText(/match every filter.*subfolders.*ignored by Git/).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  assert.doesNotMatch(await log.textContent(), /heron private|heron in the reeds/);
  await allow.click();

  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  const messages = fixture.exchanges[1].messages;
  const replies = messages.filter(m => m.role === "tool");
  assert.deepEqual(replies.map(m => m.tool_call_id), ["call0", "call1", "call2", "call3", "call4"]);
  for (const reply of replies.slice(0, 2)) assert.match(JSON.parse(reply.content).error, /glob and type.*single file/);
  const failures = replies.slice(2, 4).map(reply => JSON.parse(reply.content).error);
  for (const reason of failures) assert.match(reason, /project directory/);
  assert.match(replies[4].content, /heron in the reeds/);
  assert.doesNotMatch(JSON.stringify(messages), /heron private/);
  assert.doesNotMatch(await log.textContent(), /heron private/);
  fixture.finish(" found");
  await page.getByText("Hello found", { exact: true }).waitFor();
  await log.getByText(/^Worked for /).click();
  await log.getByText("Searched files", { exact: true }).waitFor();
  await log.getByText("Grep failed · heron in /project/guide.txt", { exact: true }).click();
  await log.getByText("Grep failed · heron in /project/other.rs", { exact: true }).click();
  assert.deepEqual(await log.locator(".output code:visible").allTextContents(), failures);
  await desktop.close(true);
});
