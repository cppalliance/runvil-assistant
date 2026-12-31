import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, savedState, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const settle = page => page.evaluate(() => new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 50)));
const attachment = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
const draft = prompt => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
async function screenshot(page, name) {
  if (!process.env.ASSISTANT_SCREENSHOT) return;
  await mkdir(process.env.ASSISTANT_SCREENSHOT, { recursive: true });
  await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, name + ".png"), scale: "css" });
}
async function revealed(page, owner) {
  await settle(page);
  assert.equal(await owner.evaluate(node => document.activeElement === node), true);
  assert.equal(await owner.evaluate(node => {
    const item = node.getBoundingClientRect(), viewport = node.closest(".transcript").getBoundingClientRect();
    return item.top >= viewport.top && item.bottom <= viewport.bottom;
  }), true, "The exact source remains inside the chat viewport after native disclosure toggles");
}

test("Show in chat finds the exact same-name answer and preserves newer drafts, tabs and preview positions", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 }); await chooseModel(page);
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer"), preview = panel.locator("#file-preview");
  const answers = page.getByRole("button", { name: "View answer in Files", exact: true });
  await page.locator("#source").setInputFiles(attachment("sent.txt", "Original sent snapshot"));
  for (const name of ["First", "Second"]) {
    await prompt.fill(name + " answer"); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish("\n\n# " + name + "\n\n```js\n" + name.toLowerCase() + "();\n```\n\n"
      + Array.from({ length: 100 }, (_, i) => name + " paragraph " + i).join("\n\n"));
    await answers.nth(name === "First" ? 0 : 1).waitFor();
  }
  await answers.nth(0).click(); await answers.nth(1).click();
  assert.equal(await panel.getByRole("tab", { name: "Answer.md", exact: true }).count(), 2);
  await prompt.fill("Keep this newer draft"); await page.locator("#source").setInputFiles(attachment("unsent.txt", "New draft attachment"));
  await page.getByRole("button", { name: "Open file unsent.txt", exact: true }).waitFor();
  await prompt.evaluate(node => node.setSelectionRange(5, 9, "backward")); const saved = await draft(prompt);
  const baseline = commands.length, requests = fixture.exchanges.length;
  await preview.focus(); await preview.press("Control+f");
  await page.getByRole("textbox", { name: "Find in file" }).fill("Second paragraph 70");
  await preview.evaluate(node => node.scrollTop = 900); await settle(page);
  const offset = await preview.evaluate(node => node.scrollTop);
  await page.locator("#transcript").evaluate(node => node.scrollTop = 0);
  // Reach the visible options action by Tab, then use the native menu's arrows.
  await panel.locator("#files-full-view").focus(); await page.keyboard.press("Tab");
  assert.equal(await panel.locator("#file-options").evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Enter"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
  assert.equal(await panel.locator("#file-show-in-chat").evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Enter"); await revealed(page, answers.nth(1));
  assert.equal(await page.locator("#find").isVisible(), false); assert.equal(await panel.isVisible(), true);
  assert.equal(await preview.evaluate(node => node.scrollTop), offset); assert.deepEqual(await draft(prompt), saved);
  await screenshot(page, "file-origin-wide");

  for (const mode of ["full", "narrow"]) {
    if (mode === "full") await panel.locator("#files-full-view").click();
    else { await panel.locator("#files-full-view").click(); await page.setViewportSize({ width: 390, height: 758 }); }
    const position = await preview.evaluate(node => node.scrollTop);
    await panel.locator("#file-options").click(); await panel.locator("#file-show-in-chat").click();
    await panel.waitFor({ state: "hidden" }); await revealed(page, answers.nth(1));
    await screenshot(page, "file-origin-" + mode);
    assert.equal(await panel.locator('[role="tab"]').count(), 2);
    await page.getByRole("button", { name: "Files", exact: true }).click(); await panel.waitFor();
    assert.equal(await preview.evaluate(node => node.scrollTop), position);
    assert.equal(await panel.getByRole("tab", { selected: true }).textContent(), "Answer.md");
    assert.deepEqual(await draft(prompt), saved);
  }
  await page.keyboard.press("Control+Alt+b"); await page.setViewportSize({ width: 1121, height: 758 });
  const code = page.locator("article").nth(1).getByRole("button", { name: "View code in Files", exact: true });
  await code.click(); await panel.locator("#file-options").click(); await panel.locator("#file-show-in-chat").click();
  await revealed(page, code);
  const sent = page.locator(".question").getByRole("button", { name: "Open file sent.txt", exact: true });
  await sent.click(); await panel.locator("#file-options").click(); await panel.locator("#file-show-in-chat").click();
  await revealed(page, sent);
  await page.getByRole("button", { name: "Open file unsent.txt", exact: true }).click();
  await panel.locator("#file-options").click(); assert.equal(await panel.locator("#file-show-in-chat").isVisible(), false);
  await page.keyboard.press("Escape");
  // A displayed offer cannot navigate after its actual source has disappeared.
  await answers.nth(1).click(); await panel.locator("#file-options").click();
  await answers.nth(1).evaluate(node => node.remove());
  await panel.locator("#file-show-in-chat").click();
  assert.equal(await panel.locator("#file-options").evaluate(node => document.activeElement === node), true);
  assert.deepEqual(await draft(prompt), saved);
  assert.deepEqual(commands.slice(baseline).filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)), []);
  assert.equal(fixture.exchanges.length, requests); await desktop.close(true);
});

test("Show in chat deliberately keeps only the source's folded activity open after Find closes", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 }); await chooseModel(page);
  const prompt = page.locator("#prompt"), first = page.locator("article").first(), panel = page.locator("#file-viewer");
  await page.locator("#source").setInputFiles([
    attachment("one.txt", "ORIGIN_NEEDLE\n" + "First output line\n".repeat(70)),
    attachment("two.txt", "Unrelated output\n".repeat(70)),
  ]);
  fixture.requestCommands({ path: "/one.txt", offset: 1, limit: 90 }, { path: "/two.txt", offset: 1, limit: 90 });
  await prompt.fill("Read two reports"); await page.locator("#send").click();
  for (const path of ["/one.txt", "/two.txt"]) {
    const card = page.locator(".approval"); await card.getByText(path, { exact: true }).waitFor();
    await card.getByRole("button", { name: "Allow once", exact: true }).click();
  }
  await first.locator(".answer").getByText("Hello", { exact: true }).waitFor(); fixture.finish(" done");
  await first.locator(".answer-actions").waitFor();
  await first.getByRole("button", { name: "Show all activity", exact: true }).click();
  const owner = first.getByRole("button", { name: "View output in Files", exact: true }).first();
  await owner.click();
  await first.getByRole("button", { name: "Collapse activity", exact: true }).click();
  await prompt.fill("Keep tool-reading draft"); await prompt.evaluate(node => node.setSelectionRange(2, 6));
  const saved = await draft(prompt), requests = fixture.exchanges.length;
  await prompt.focus(); await prompt.press("Control+f");
  await page.getByRole("textbox", { name: "Find in chat", exact: true }).fill("ORIGIN_NEEDLE");
  await page.locator("#find output").getByText("1 / 1 results", { exact: true }).waitFor();
  await panel.locator("#file-options").click(); await panel.locator("#file-show-in-chat").click();
  await revealed(page, owner); assert.equal(await page.locator("#find").isVisible(), false);
  assert.equal(await owner.evaluate(node => {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement && !parent.open) return false;
    }
    return true;
  }), true);
  assert.equal(await first.locator(".tool-group > details").nth(1).evaluate(node => node.open), false);
  // Later Find cleanup must not undo this explicit navigation choice.
  await prompt.focus(); await prompt.press("Control+f"); await page.keyboard.press("Escape"); await settle(page);
  assert.equal(await owner.isVisible(), true); assert.deepEqual(await draft(prompt), saved);
  assert.equal(fixture.exchanges.length, requests); await desktop.close(true);
});

test("a project preview never offers Show in chat even with a same-named draft attachment", options, async t => {
  const { fixture, launch, profile } = await session(t), root = join(profile, "Project");
  await mkdir(root); await writeFile(join(root, "same.txt"), "Project preview");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep draft", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch(), { page } = desktop, panel = page.locator("#file-viewer");
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#source").setInputFiles(attachment("same.txt", "Unsent snapshot"));
  await page.getByRole("button", { name: "Open file same.txt", exact: true }).click();
  await panel.getByRole("treeitem", { name: "same.txt", exact: true }).click();
  await panel.locator("#file-source").getByText("Project preview", { exact: true }).waitFor();
  await panel.locator("#file-options").click(); assert.equal(await panel.locator("#file-show-in-chat").isVisible(), false);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep draft");
  assert.equal(fixture.exchanges.length, 0); await desktop.close(true);
});
