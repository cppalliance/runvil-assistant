import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "../desktop.mjs";

test("context follows each inference across approval and reconnect, then rolls back on Stop", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const resumed = Promise.withResolvers();
  let drop;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    drop = () => Promise.all([socket.close(), server.close()]);
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      socket.send(frame);
      if (event.kind === "resumed" && event.resume) resumed.resolve(event.resume);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await page.locator("#prompt").click();
  await page.keyboard.press("Control+Comma");
  const displaySettings = page.getByRole("dialog", { name: "Settings", exact: true });
  await displaySettings.getByRole("button", { name: "Appearance", exact: true }).click();
  await displaySettings.getByRole("checkbox", { name: "Show context usage when available" }).check();
  await page.keyboard.press("Escape");
  await displaySettings.waitFor({ state: "hidden" });
  await page.getByTitle("Select model").click();
  const model = page.getByRole("textbox", { name: "Runvil model" });
  await model.fill("openrouter/openai/gpt-5.4-mini");
  await model.press("Enter");

  const prompt = page.getByRole("textbox", { name: "Message" });
  const answer = page.locator(".answer").last();
  const card = page.getByRole("region", { name: "Permission requested · Read" });
  const deny = card.getByRole("button", { name: "Deny" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const usage = async (percent, tokens) => {
    await page.getByRole("img", { name: `Context usage: ${percent}%`, exact: true }).focus();
    await page.getByRole("tooltip").getByText(`${tokens}k / 400k tokens used`, { exact: true }).waitFor();
    await prompt.focus();
  };
  const review = async command => {
    await card.getByText(command, { exact: true }).waitFor();
    await usage(3, 10);
  };

  await prompt.fill("Establish a baseline");
  await prompt.press("Enter");
  await answer.getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" baseline", 100000);
  await stop.waitFor({ state: "hidden" });
  await usage(25, 100);

  fixture.requestCommands({ path: "/first.txt" });
  await prompt.fill("Review two commands");
  await prompt.press("Enter");
  await review("/first.txt");
  await drop();
  assert.deepEqual((await resumed.promise).approval, { step: 1, request: 1 });
  await review("/first.txt");
  assert.equal(fixture.exchanges.length, 2);
  await stop.click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  await usage(25, 100);

  // Each model round reports the same 10k context, including the shared prompt.
  assert.equal(await prompt.inputValue(), "Review two commands");
  fixture.requestCommands({ path: "/first.txt" });
  await prompt.press("Enter");
  await review("/first.txt");
  fixture.requestCommands({ path: "/second.txt" });
  await deny.click();
  await review("/second.txt");
  await deny.click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  await usage(3, 10);
  fixture.finish(" complete", 256000);
  await answer.getByText("Hello complete", { exact: true }).waitFor();
  await stop.waitFor({ state: "hidden" });
  await usage(64, 256);
  assert.equal(fixture.exchanges.length, 5);
  await desktop.close(true);
});
