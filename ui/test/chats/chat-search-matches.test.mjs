import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, savedState, session } from "../desktop.mjs";

const effects = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));

test("search chooses a later identical excerpt, restores an archived chat, and rejects vanished exact turns", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { id: "matching-project", path: toNamespacedPath(join(profile, "project")),
    name: "Deployment diagnostics and release verification for the exceptionally long named workspace" };
  await mkdir(project.path); await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ items: [], selected: null, projects: [project] })));
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload();
  await page.getByRole("group", { name: project.name, exact: true })
    .getByRole("button", { name: "Start new chat in " + project.name, exact: true }).click();
  await chooseModel(page);
  const prompt = page.locator("#prompt"), dialog = page.locator("#switcher"), query = page.locator("#query");
  const results = page.locator("#results [role=option]");
  const selected = title => page.locator('nav .chat[aria-current="page"]').filter({ hasText: title }).waitFor();
  const reply = " deployment failed\n\n" + "Repeated reading context.\n\n".repeat(35);
  for (const [index, question] of ["Repeated matches", "Middle note", "Later matching turn"].entries()) {
    await prompt.fill(question); await page.locator("#send").click();
    await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
    fixture.finish(index === 1 ? " unrelated reply" : reply);
    await page.locator(".answer-actions").nth(index).waitFor();
  }
  await page.locator("#transcript").evaluate(node => { window.matchingRows = [...node.querySelectorAll("article")]; });
  await page.getByRole("button", { name: "Current chat options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await page.locator("nav .chat").filter({ hasText: "Repeated matches" }).waitFor({ state: "hidden" });
  await page.locator("#create").click(); await prompt.fill("Keep my current draft");
  await page.locator("#source").setInputFiles({ name: "kept.txt", mimeType: "text/plain", buffer: Buffer.from("Unsent context") });
  const attachment = page.getByRole("button", { name: "Open file kept.txt", exact: true }); await attachment.waitFor();
  await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(5, 12, "backward"));
  const saved = await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  const baseline = effects(commands).length;
  const search = async () => {
    await prompt.press("Control+k"); await dialog.waitFor(); await query.fill("deployment failed");
  };
  await search(); assert.equal(await results.count(), 2);
  const captions = await results.locator("small").allTextContents();
  assert.match(captions[0], /^Turn 1 · Archived · Restore and open ·/);
  assert.match(captions[1], /^Turn 3 · Archived · Restore and open ·/);
  assert.ok(captions.every(caption => caption.includes(project.name)));
  assert.equal(captions[0].replace("Turn 1", "Turn N"), captions[1].replace("Turn 3", "Turn N"));
  assert.equal(await page.evaluate(() => window.matchingRows[2].isConnected), false, "An inactive archived body is detached but searchable");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await mkdir(process.env.ASSISTANT_SCREENSHOT, { recursive: true });
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "matching-turns.png"), scale: "css" });
  }
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.setViewportSize({ width: 580, height: 720 });
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.deepEqual(await results.locator("small").evaluateAll(nodes => nodes.map(node => {
    const range = document.createRange(); range.setStart(node.firstChild, 0); range.setEnd(node.firstChild, 6);
    const text = range.getBoundingClientRect(), bounds = node.getBoundingClientRect();
    return node.scrollWidth > node.clientWidth && text.left >= bounds.left && text.right <= bounds.right;
  })), [true, true], "Turn numbers remain visible when the long project captions are clipped");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "matching-turns-narrow.png"), scale: "css" });
  }
  await page.setViewportSize(size);
  await query.press("ArrowDown");
  await query.evaluate(node => {
    node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
  });
  assert.ok(await dialog.isVisible());
  await query.evaluate(node => node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await page.keyboard.down("Enter"); await dialog.waitFor({ state: "hidden" }); await selected("Repeated matches");
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await page.waitForFunction(() => {
    const top = window.matchingRows[2].getBoundingClientRect().top;
    const view = document.querySelector("#transcript").getBoundingClientRect();
    return top >= view.top - 1 && top < view.top + 100;
  });
  assert.equal(effects(commands).length, baseline);
  await prompt.press("Control+k"); await dialog.waitFor();
  await dialog.getByRole("button", { name: "Return to Keep my current draft", exact: true }).click();
  await dialog.waitFor({ state: "hidden" }); await selected("Keep my current draft");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), saved);
  assert.ok(await attachment.isVisible());

  await search(); await page.locator("#search-project").selectOption(JSON.stringify(project.id));
  await page.evaluate(() => {
    window.oldSearchOption = document.querySelector("#results [role=option]");
    window.matchingRows[0].remove();
    window.oldSearchOption.click();
  });
  assert.ok(await dialog.isVisible()); assert.equal(await query.inputValue(), "deployment failed");
  assert.equal(await page.locator("#search-project").inputValue(), JSON.stringify(project.id));
  assert.equal(await results.count(), 1);
  await page.evaluate(() => window.oldSearchOption.click());
  assert.ok(await dialog.isVisible());
  await query.press("Escape"); await dialog.waitFor({ state: "hidden" });
  await selected("Keep my current draft");

  await search();
  await dialog.evaluate(node => node.addEventListener("close", () => { window.matchingRows[2].remove(); }, { capture: true, once: true }));
  await query.press("Enter"); await dialog.waitFor({ state: "hidden" });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await selected("Keep my current draft");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), saved);
  await search(); await page.locator("#no-results").waitFor();
  await query.fill("Repeated matches"); assert.equal(await results.count(), 1);
  assert.doesNotMatch(await results.textContent(), /Turn \d/);
  await query.fill("current draft"); assert.equal(await results.count(), 1);
  await query.fill(""); assert.equal(await results.count(), 2);
  await query.press("Escape"); await dialog.waitFor({ state: "hidden" });
  assert.equal(effects(commands).length, baseline); assert.equal(fixture.exchanges.length, 3);
  assert.ok(await attachment.isVisible());
  await desktop.close(true);
});
