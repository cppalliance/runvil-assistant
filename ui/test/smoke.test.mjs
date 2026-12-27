import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "./desktop.mjs";

// Keep this path short and fixed. Add new gestures to focused suites.
test("open the desktop, send, stream, finish and close", {
  skip: process.platform !== "win32", timeout: 40000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Check the connection");
  await chooseModel(page);
  await prompt.press("Enter");
  const answer = page.locator(".answer");
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(fixture.exchanges[0].model, "vendor/fixture");
  assert.match(JSON.stringify(fixture.exchanges[0].messages.at(-1)), /Check the connection/);
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  fixture.finish(" from Runvil");
  await answer.getByText("Hello from Runvil", { exact: true }).waitFor();
  await page.getByText(/Worked for/).waitFor();
  await desktop.close(true);
});
