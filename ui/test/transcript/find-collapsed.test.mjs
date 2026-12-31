import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("Find reveals collapsed public tool results and restores only its own disclosures", {
  skip: process.platform !== "win32", timeout: 80000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [], permissions = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "turn" && event.event.kind === "permission") permissions.push(event);
      client.send(frame);
    });
  });
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), find = page.getByRole("textbox", { name: "Find in chat" });
  const count = page.locator("#find output"), log = page.locator("#transcript");
  const text = "Before the result\n".repeat(80) + "NEEDLE_ALPHA\n" + "After the result\n".repeat(80);
  const attachment = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.locator("#source").setInputFiles([attachment("one.txt", text), attachment("two.txt", "NEEDLE_BETA")]);
  fixture.requestCommands({ path: "/one.txt", offset: 1, limit: 200 }, { path: "/two.txt", offset: 1, limit: 1 });
  await prompt.fill("Inspect the attached reports"); await page.locator("#send").click();
  for (const path of ["/one.txt", "/two.txt"]) {
    await page.locator(".approval").getByText(path, { exact: true }).waitFor();
    await page.locator(".approval").getByRole("button", { name: "Allow once", exact: true }).click();
  }
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" inspected"); await page.locator(".answer").getByText("Hello inspected", { exact: true }).waitFor();
  const first = log.locator("article").first();
  const results = first.locator(".tool-group > details");
  const state = () => first.locator("details").evaluateAll(nodes => nodes.map(node => node.open));
  assert.deepEqual(await state(), [false, false, false, false]);
  await prompt.fill("Keep this draft"); await prompt.evaluate(node => node.setSelectionRange(5, 9));
  await prompt.press("Control+f");
  // Exercise actual browser visibility semantics in both open and folded details.
  await log.evaluate(root => {
    const fixture = document.createElement("div"); fixture.dataset.findVisibilityTest = "true";
    for (const open of [true, false]) for (const mode of ["display", "visibility", "opacity", "contentVisibility", "hidden", "ariaHidden"]) {
      const details = document.createElement("details"), summary = document.createElement("summary"), pre = document.createElement("pre");
      details.open = open; summary.textContent = "Visibility fixture"; pre.textContent = "EXCLUDED_TOKEN";
      if (mode === "hidden") pre.hidden = true;
      else if (mode === "ariaHidden") pre.ariaHidden = "true";
      else pre.style[mode] = mode === "display" ? "none" : mode === "opacity" ? "0" : "hidden";
      details.append(summary, pre); fixture.append(details);
    }
    root.append(fixture);
  });
  await find.fill("EXCLUDED_TOKEN");
  assert.equal(await count.textContent(), "0 results", await page.evaluate(() =>
    [...CSS.highlights.get("chat-current") ?? []].map(range => range.startContainer.parentElement.outerHTML).join("\n")));
  await page.locator("[data-find-visibility-test]").evaluate(node => node.remove());
  await find.fill("needle_alpha");
  assert.equal(await count.textContent(), "1 / 1 results");
  assert.deepEqual(await state(), [true, true, true, false]);
  await page.waitForFunction(() => {
    const range = [...CSS.highlights.get("chat-current")][0];
    const hit = range.getBoundingClientRect(), viewport = document.querySelector("#transcript").getBoundingClientRect();
    return hit.height > 0 && hit.top >= viewport.top && hit.bottom <= viewport.bottom;
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await page.evaluate(() => {
    const hit = [...CSS.highlights.get("chat-current")][0].getBoundingClientRect();
    const viewport = document.querySelector("#transcript").getBoundingClientRect();
    return hit.top >= viewport.top && hit.bottom <= viewport.bottom;
  }), "Disclosure toggle scrolling must leave the active match visible");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT, scale: "css" });
  await find.fill("needle_beta");
  assert.deepEqual(await state(), [true, true, false, true]);
  // A user opens another result while finding. Preserve that manual choice.
  await results.nth(0).locator(":scope > summary").press("Enter");
  await find.press("Escape"); await page.locator("#find").waitFor({ state: "hidden" });
  assert.deepEqual(await state(), [true, true, true, false]);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Keep this draft", 5, 9]);
  assert.equal(await prompt.evaluate(node => document.activeElement === node), true);
  await first.locator(":scope > div details.history > summary").first().click();
  const beforeSearch = await state();
  await prompt.press("Control+f"); await find.fill("needle_alpha"); await find.fill("");
  assert.deepEqual(await state(), beforeSearch, "Clearing a query restores only Find-opened ancestors");
  await find.fill("needle_alpha");
  const previousRow = await first.elementHandle();
  await page.locator("#create").click();
  assert.deepEqual(await previousRow.evaluate(node => [...node.querySelectorAll("details")].map(group => group.open)), beforeSearch);
  await page.locator("nav .chat").filter({ hasText: "Inspect the attached reports" }).click();
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.equal(await page.locator("#find").isVisible(), false);
  assert.equal(commands.filter(command => command.kind === "decide").length, 2);
  assert.equal(fixture.exchanges.length, 2);

  await page.locator("#source").setInputFiles(attachment("review.txt", "Review remains pending"));
  fixture.requestCommands({ path: "/review.txt", offset: 1, limit: 1 });
  await prompt.fill("Ask before reading"); await page.locator("#send").click();
  await page.locator(".approval").getByText("/review.txt", { exact: true }).waitFor();
  await prompt.fill("An unsent follow-up"); await prompt.press("Control+f"); await find.fill("needle_beta");
  await results.nth(1).locator("code").waitFor();
  await find.press("Escape");
  assert.equal(await prompt.inputValue(), "An unsent follow-up");
  assert.equal(commands.filter(command => command.kind === "decide").length, 2);
  assert.equal(commands.filter(command => command.kind === "stop").length, 0);
  await page.locator(".approval").getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const decision = commands.filter(command => command.kind === "decide").at(-1);
  assert.deepEqual(decision.key, permissions.at(-1).key); assert.equal(decision.request, permissions.at(-1).event.request);
  fixture.finish(" denied"); await page.locator(".answer").last().getByText("Hello denied", { exact: true }).waitFor();
  const requests = fixture.exchanges.length;
  await page.reload(); await page.locator(".answer").last().getByText("Hello denied", { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 758 });
  await prompt.press("Control+f"); await find.fill("needle_alpha");
  await results.nth(0).locator("code").waitFor();
  assert.equal(await count.textContent(), "1 / 1 results");
  assert.ok(await log.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  assert.ok(await page.evaluate(() => {
    const hit = [...CSS.highlights.get("chat-current")][0].getBoundingClientRect();
    const viewport = document.querySelector("#transcript").getBoundingClientRect();
    return hit.height > 0 && hit.top >= viewport.top && hit.bottom <= viewport.bottom;
  }));
  await find.press("Escape");
  assert.equal(fixture.exchanges.length, requests, "Searching restored history never replays a tool or model request");
  await desktop.close(true);
});
