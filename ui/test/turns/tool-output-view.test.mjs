import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const consequential = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer", "previewFile"].includes(command.kind));
async function unfold(page) {
  const first = page.locator("#transcript article").first();
  for (const selector of ["details.history", ".tool-group", ".tool-group > details"]) {
    const group = first.locator(selector).first();
    if (!await group.evaluate(node => node.open)) await group.locator(":scope > summary").click();
  }
  return first.getByRole("button", { name: "View output in Files", exact: true }).first();
}

test("read a public tool output in Files without replay, preserve the draft and retain the exact snapshot after reload", {
  skip: process.platform !== "win32", timeout: 85000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], outputs = [], permissions = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const envelope = JSON.parse(frame);
      if (envelope.kind === "turn") {
        if (envelope.event.kind === "output") outputs.push(envelope.event);
        if (envelope.event.kind === "permission") permissions.push(envelope);
      }
      client.send(frame);
    });
  });
  await page.reload(); await chooseModel(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt"), panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  const text = "<script>untrusted()</script>\n" + "Public output line\n".repeat(110)
    + "OUTPUT_NEEDLE 雪\n" + "long-output-".repeat(120);
  await page.locator("#source").setInputFiles({ name: "report.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  fixture.requestCommands({ path: "/report.txt", offset: 1, limit: 200 });
  await prompt.fill("Inspect long public tool output"); await page.locator("#send").click();
  await page.locator(".approval").getByText("/report.txt", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "View output in Files", exact: true }).count(), 0);
  await page.locator(".approval").getByRole("button", { name: "Allow once", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" inspected"); await page.locator(".answer-actions").waitFor();
  assert.equal(outputs.length, 1);
  const original = outputs[0].text, baseline = consequential(commands).length, requests = fixture.exchanges.length;
  assert.match(original, /OUTPUT_NEEDLE/);
  const open = await unfold(page);
  await prompt.fill("Keep this follow-up draft"); await prompt.evaluate(node => node.setSelectionRange(5, 9));
  await open.press("Enter"); await panel.waitFor();
  assert.equal(await source.textContent(), original);
  assert.equal(await source.locator("*").count(), 0, "Output remains literal public text");
  assert.equal(await panel.getByRole("tab", { name: "Read output (1)", exact: true }).count(), 1);
  await page.keyboard.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in file" });
  await find.fill("OUTPUT_NEEDLE");
  assert.equal(await page.locator("#find output").textContent(), "1 / 1 results");
  await find.press("Escape");
  await panel.getByRole("button", { name: "File viewer options" }).click();
  await panel.locator("#file-wrap").click();
  assert.ok(await source.evaluate(node => node.classList.contains("wrapped")));
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copiedToolOutput = text; }; });
  await panel.getByRole("button", { name: "File viewer options" }).click();
  await panel.getByRole("menuitem", { name: "Copy file contents", exact: true }).click();
  assert.equal(await page.evaluate(() => window.copiedToolOutput), original);
  await panel.getByRole("button", { name: "Enter full view", exact: true }).click();
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "tool-output-full.png"), scale: "css" });
  await source.press("Escape"); await panel.waitFor({ state: "hidden" });
  assert.ok(await open.evaluate(node => node === document.activeElement));
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep this follow-up draft", 5, 9]);
  await page.keyboard.press("Control+Shift+t"); await panel.waitFor();
  assert.equal(await source.textContent(), original);
  await source.press("Escape");
  assert.equal(consequential(commands).length, baseline);
  assert.equal(fixture.exchanges.length, requests);

  fixture.requestCommands({ path: "/report.txt", offset: 1, limit: 1 });
  await prompt.fill("Ask before another read"); await page.locator("#send").click();
  const card = page.locator(".approval");
  await card.getByRole("button", { name: "Deny", exact: true }).waitFor();
  const pending = permissions.at(-1), beforeViewing = consequential(commands).length;
  await prompt.fill("Unsent while approval waits"); await prompt.evaluate(node => node.setSelectionRange(3, 8));
  await open.click(); await source.getByText(original, { exact: true }).waitFor();
  await source.press("Escape");
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Unsent while approval waits", 3, 8]);
  assert.equal(consequential(commands).length, beforeViewing);
  await card.getByRole("button", { name: "Deny", exact: true }).click();
  const decision = commands.filter(command => command.kind === "decide").at(-1);
  assert.deepEqual(decision.key, pending.key); assert.equal(decision.request, pending.event.request);
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" declined"); await page.locator(".answer").last().getByText("Hello declined", { exact: true }).waitFor();

  const after = fixture.exchanges.length;
  await page.reload(); await page.locator(".answer").last().getByText("Hello declined", { exact: true }).waitFor();
  const restored = await unfold(page);
  await page.setViewportSize({ width: 390, height: 758 });
  await restored.click(); await panel.waitFor();
  assert.equal(await source.textContent(), original);
  assert.ok(await page.locator("main").evaluate(node => node.inert));
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "tool-output-narrow.png"), scale: "css" });
  await source.press("Escape");
  const stale = await restored.elementHandle();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#create").click();
  await stale.evaluate(node => node.click());
  assert.ok(await panel.isHidden());
  assert.equal(await source.textContent(), "");
  assert.equal(fixture.exchanges.length, after, "Reading restored output never reruns a model or tool");
  await desktop.close(true);
});
