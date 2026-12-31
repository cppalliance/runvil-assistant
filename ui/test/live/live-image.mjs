// Explicit local-model verification; never part of the fixture test runner.
import assert from "node:assert/strict";
import { test } from "node:test";
import { liveSession } from "../desktop.mjs";
import { waitForTurn } from "./live-progress.mjs";

const [model, ...extra] = process.argv.slice(2);
if (process.env.CI || !model?.startsWith("unsloth/") || extra.length) {
  throw Error("Run locally with node ui/test/live/live-image.mjs <exact-unsloth-model>");
}

test("a local image-only turn completes or preserves its draft for explicit text recovery", { timeout: 650000 }, async t => {
  const { launch } = await liveSession(t);
  const desktop = await launch();
  const { page } = desktop;
  const events = [], asks = [];
  page.on("websocket", socket => {
    socket.on("framesent", ({ payload }) => {
      const command = JSON.parse(String(payload));
      if (command.kind === "ask") asks.push(command);
    });
    socket.on("framereceived", ({ payload }) => {
      const wire = JSON.parse(String(payload));
      if (wire.kind === "turn") events.push(wire.event);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await page.getByTitle("Select model").click();
  await page.getByRole("textbox", { name: "Runvil model" }).fill(model);
  await page.getByRole("button", { name: "Use model" }).click();
  const image = await page.screenshot({ scale: "css", clip: { x: 0, y: 0, width: 600, height: 400 } });
  await page.locator("#source").setInputFiles({ name: "assistant.png", mimeType: "image/png", buffer: image });
  await page.locator("#selected").getByRole("button", { name: "assistant.png", exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector("#send").disabled);
  assert.equal(await page.locator("#prompt").inputValue(), "");
  await page.locator("#send").click();
  await waitForTurn(page, events, 0);
  assert.equal(asks.length, 1);
  assert.equal(asks[0].model, model);
  assert.equal(asks[0].prompt, "");
  assert.deepEqual(asks[0].files, [{ kind: "image", data: "data:image/png;base64," + image.toString("base64") }]);
  const failed = events.find(event => event.kind === "failed");
  assert.equal(events.some(event => event.kind === "permission"), false, "No tool permission was granted by this test");
  if (failed) {
    assert.equal(failed.message, "The model request failed. Check your message, attachments and model settings.");
    assert.equal(await page.locator("#prompt").inputValue(), "");
    const selected = page.locator("#selected");
    await selected.getByRole("button", { name: "assistant.png", exact: true }).waitFor();
    assert.equal(await selected.locator("img").getAttribute("src"), asks[0].files[0].data);
    const boundary = events.length;
    await selected.getByRole("button", { name: "Remove assistant.png", exact: true }).click();
    assert.ok(await page.getByRole("button", { name: "Send", exact: true }).isDisabled());
    await page.locator("#prompt").fill("Reply with OK.");
    await page.locator("#send").click();
    await waitForTurn(page, events, 0);
    assert.equal(asks.length, 2);
    assert.equal(asks[1].model, model);
    assert.equal(asks[1].prompt, "Reply with OK.");
    assert.deepEqual(asks[1].files, []);
    assert.ok(events.slice(boundary).some(event => event.kind === "answer" && !event.partial), "Expected completed explicit text recovery");
    assert.ok((await page.locator(".answer").last().innerText()).trim());
    t.diagnostic("Configured local model rejected image input; attachment preservation and explicit text recovery verified. Live image success remains unverified.");
  } else {
    assert.ok(events.some(event => event.kind === "answer" && !event.partial), "Expected a completed image response");
    assert.ok((await page.locator(".answer").last().innerText()).trim());
    t.diagnostic("Configured local model completed the image-only turn.");
  }
  await desktop.close(true);
});
