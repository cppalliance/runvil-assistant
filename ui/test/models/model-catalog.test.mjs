import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "../desktop.mjs";

test("reopen and retry a cached model list without losing the image draft", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  let failListing = false;
  const commands = [];
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "catalog" && failListing) {
        failListing = false;
        event.models = null;
        socket.send(JSON.stringify(event));
      } else socket.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Compare these two screenshots");
  const screenshot = await page.screenshot({ scale: "css" });
  await page.locator("#source").setInputFiles([
    { name: "first.png", mimeType: "image/png", buffer: screenshot },
    { name: "second.png", mimeType: "image/png", buffer: screenshot },
  ]);
  const images = page.locator("#selected .open-image img");
  await page.locator("#selected").getByRole("button", { name: "second.png", exact: true }).waitFor();
  const originalImages = await images.evaluateAll(nodes => nodes.map(node => ({ name: node.alt, data: node.src })));
  const select = page.getByTitle("Select model");
  const load = page.getByRole("button", { name: "Load models" });
  const search = page.getByRole("combobox", { name: "Search models" });
  const results = page.getByRole("listbox", { name: "Provider models" });
  const [oldLimit, refreshedLimit] = await page.evaluate(() => [65536, 32000].map(limit => limit.toLocaleString() + " token context"));
  await select.click();
  await page.getByRole("combobox", { name: "Model provider" }).selectOption("openrouter");
  await load.click();
  await page.getByText(/Models unavailable/).waitFor();
  await load.click();
  for (let i = 0; i < 100 && !fixture.listings[1]; i++) await delay(30);
  assert.ok(fixture.listings[1]);
  fixture.listings[1].end(JSON.stringify({ data: [
    { id: "vendor/fixture", context_length: 65536 }, { id: "vendor/swift" },
  ] }));
  await results.getByRole("option").filter({ hasText: oldLimit }).waitFor();
  await search.fill("swift");
  await page.keyboard.press("Escape");
  const beforeReopen = fixture.listings.length;
  await select.click();
  await search.waitFor();
  assert.equal(await search.inputValue(), "");
  assert.equal(await results.getByRole("option").count(), 2);
  assert.equal(fixture.listings.length, beforeReopen);

  failListing = true;
  await load.click();
  await page.getByText(/Showing the last loaded list/).waitFor();
  await results.getByRole("option").filter({ hasText: oldLimit }).waitFor();
  await page.keyboard.press("Escape");
  await select.click();
  await page.getByText(/Showing the last loaded list/).waitFor();
  assert.equal(fixture.listings.length, 3);
  await load.click();
  await results.getByRole("option").filter({ hasText: refreshedLimit }).waitFor();
  assert.ok(await page.getByText(/Showing the last loaded list/).isHidden());
  await search.fill("swift");
  await search.press("Enter");
  assert.equal(await page.locator("#model-name").textContent(), "openrouter/vendor/swift");
  assert.equal(await prompt.inputValue(), "Compare these two screenshots");
  assert.deepEqual(await images.evaluateAll(nodes => nodes.map(node => ({ name: node.alt, data: node.src }))), originalImages);
  assert.equal(commands.filter(command => command.kind === "browse").length, 4);
  assert.equal(commands.filter(command => command.kind === "ask").length, 0);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
