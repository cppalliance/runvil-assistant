import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("expand a completed turn’s activity, keep explicit Find choices, and leave a live approval unchanged", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), first = page.locator("#transcript article").first();
  const attachment = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.locator("#source").setInputFiles([
    attachment("one.txt", "ACTIVITY_ALPHA\n" + "Public line\n".repeat(22)),
    attachment("two.txt", "ACTIVITY_BETA\n" + "Second line\n".repeat(22)),
    attachment("three.txt", "Do not read this"),
  ]);
  fixture.requestCommands({ path: "/one.txt", offset: 1, limit: 30 }, { path: "/two.txt", offset: 1, limit: 30 },
    { path: "/three.txt", offset: 1, limit: 1 });
  await prompt.fill("Inspect several reports"); await page.locator("#send").click();
  for (const [path, decision] of [["/one.txt", "Allow once"], ["/two.txt", "Allow once"], ["/three.txt", "Deny"]]) {
    const card = page.locator(".approval"); await card.getByText(path, { exact: true }).waitFor();
    assert.equal(await first.getByRole("button", { name: "Show all activity", exact: true }).count(), 0);
    await card.getByRole("button", { name: decision, exact: true }).click();
  }
  await first.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  // An individually opened result must remain open when completion adds controls.
  const group = first.locator(".tool-group");
  await group.locator(":scope > summary").click();
  const result = group.locator(":scope > details").first();
  await result.locator(":scope > summary").click();
  fixture.finish(" inspected"); await first.locator(".answer-actions").waitFor();
  assert.ok(await result.evaluate(node => node.open));
  await prompt.fill("Keep this independent draft");
  await page.locator("#source").setInputFiles(attachment("kept.txt", "Unsent attachment"));
  await page.getByRole("button", { name: "Open file kept.txt", exact: true }).waitFor();
  await prompt.evaluate(node => node.setSelectionRange(5, 9));
  const baseline = commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length;
  const requests = fixture.exchanges.length;
  const show = first.getByRole("button", { name: "Show all activity", exact: true });
  await show.scrollIntoViewIfNeeded(); const top = (await show.boundingBox()).y;
  await show.click();
  const collapse = first.getByRole("button", { name: "Collapse activity", exact: true });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(Math.abs((await collapse.boundingBox()).y - top) < 2, "Bulk expansion keeps its control anchored");
  assert.ok(await collapse.evaluate(node => document.activeElement === node));
  const state = () => first.locator("details").evaluateAll(nodes => nodes.map(node => node.open));
  assert.ok((await state()).every(Boolean));
  assert.ok(await first.getByText("Declined · Read", { exact: true }).isVisible());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await mkdir(process.env.ASSISTANT_SCREENSHOT, { recursive: true });
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "activity-expanded.png"), scale: "css" });
  }
  await collapse.press("Enter");
  assert.ok((await state()).every(open => !open));
  await show.focus(); await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.ok((await state()).every(Boolean), "Held Enter must not immediately collapse the newly opened details");
  await collapse.click();
  assert.ok((await state()).every(open => !open));

  const find = page.getByRole("textbox", { name: "Find in chat", exact: true });
  await prompt.press("Control+f"); await find.fill("ACTIVITY_ALPHA");
  await page.locator("#find output").getByText("1 / 1 results", { exact: true }).waitFor();
  await show.click(); await find.press("Escape");
  assert.ok((await state()).every(Boolean), "Closing Find keeps the explicit Show-all choice");
  await prompt.press("Control+f"); await find.fill("ACTIVITY_BETA");
  await collapse.click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok((await state()).every(open => !open), "Passive Find refresh respects explicit Collapse");
  await find.press("Escape");
  await prompt.press("Control+f"); await find.fill("ACTIVITY_ALPHA"); await find.press("Escape");
  assert.ok((await state()).every(open => !open), "Find without a manual gesture restores its temporary expansion");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep this independent draft", 5, 9]);
  assert.ok(await page.getByRole("button", { name: "Open file kept.txt", exact: true }).isVisible());
  assert.equal(fixture.exchanges.length, requests);
  assert.equal(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind)).length, baseline);

  fixture.announce("Review another read.", { path: "/kept.txt" });
  await prompt.fill("Wait for my permission"); await page.locator("#send").click();
  const card = page.locator(".approval"), deny = card.getByRole("button", { name: "Deny", exact: true });
  await deny.waitFor(); await prompt.fill("Keep the pending follow-up");
  const decisions = commands.filter(command => command.kind === "decide").length;
  await show.click(); await collapse.click();
  assert.ok(await deny.isVisible()); assert.ok(await deny.isEnabled());
  assert.equal(commands.filter(command => command.kind === "decide").length, decisions);
  assert.equal(await prompt.inputValue(), "Keep the pending follow-up");
  await deny.click(); await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" denied"); await page.locator(".answer-actions").nth(1).waitFor();
  const stale = await show.elementHandle();
  await page.locator("#create").click(); await stale.evaluate(node => node.click());
  assert.equal(await page.locator("#transcript article").count(), 0);
  assert.equal(await prompt.inputValue(), "");
  await desktop.close(true);
});
