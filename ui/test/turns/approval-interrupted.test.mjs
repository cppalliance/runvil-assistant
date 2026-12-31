import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, session } from "../desktop.mjs";

test("a disconnected approval cannot take focus from another draft or its Files overlay", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const reconnect = Promise.withResolvers();
  t.after(() => reconnect.resolve());
  const sent = [];
  let drop;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    drop = () => Promise.all([client.close(), server.close()]);
    client.onMessage(async frame => {
      const { kind, recover } = JSON.parse(frame);
      if (recover?.length) await reconnect.promise;
      if (["ask", "decide", "stop"].includes(kind)) sent.push(kind);
      server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  await page.setViewportSize({ width: 390, height: 758 });
  const prompt = page.locator("#prompt");
  const command = page.getByRole("region", { name: "Permission requested · Read" });
  const label = "Permission requested · Read · Ctrl+Alt+A";
  const jump = page.getByRole("button", { name: label, exact: true });
  const preview = page.locator("#file-source");
  const focused = node => node.evaluate(el => el === document.activeElement);
  fixture.requestCommands({ path: "/first.txt" });
  await prompt.fill("Original request");
  await prompt.press("Enter");
  await command.getByText("/first.txt", { exact: true }).waitFor();
  await page.locator("#create").click();
  await prompt.fill("Other draft");
  await page.locator("#source").setInputFiles({
    name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("unsent notes"),
  });
  const file = page.getByRole("button", { name: "Open file notes.txt" });
  await file.waitFor();
  const prior = await jump.elementHandle();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: process.env.ASSISTANT_SCREENSHOT.replace(/launch[.]png$/, "pending-approval.png"), scale: "css" });
  }
  await file.click();
  await preview.waitFor();
  await page.waitForFunction(() => document.querySelector("main").inert);
  await drop();
  await page.getByText("Reconnecting…", { exact: true }).waitFor();
  assert.equal(await page.locator("#connection button").count(), 0);
  await prior.evaluate(el => el.click());
  await preview.press("Control+Alt+a");
  assert.ok(await focused(preview));
  assert.equal(await prompt.inputValue(), "Other draft");
  assert.deepEqual(sent, ["ask"]);

  reconnect.resolve();
  // The button is behind the overlay, outside the accessibility tree.
  await page.locator("#connection").getByText(label, { exact: true }).waitFor();
  assert.ok(await focused(preview));
  await preview.press("Control+Alt+a");
  await command.getByText("/first.txt", { exact: true }).waitFor();
  assert.ok(await focused(command));
  assert.ok(await page.locator("#file-viewer").isHidden());
  assert.equal(await page.locator(".approval").count(), 1);
  assert.deepEqual(sent, ["ask"]);

  await page.setViewportSize({ width: 1121, height: 758 });
  const draft = page.locator("nav .chat").filter({ hasText: "Other draft" });
  await draft.click();
  assert.equal(await prompt.inputValue(), "Other draft");
  await file.waitFor();
  await jump.press("Enter");
  assert.ok(await focused(command));
  assert.ok(await jump.isHidden());
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  await draft.click();
  await prior.evaluate(el => el.click());
  await prior.dispose();
  assert.ok(await jump.isHidden());
  assert.equal(await prompt.inputValue(), "Other draft");
  assert.deepEqual(sent, ["ask", "stop"]);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
