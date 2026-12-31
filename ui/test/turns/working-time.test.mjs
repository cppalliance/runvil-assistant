import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("a silent turn shows elapsed time, catches up on reload and freezes at completion", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      const event = wire.kind === "turn" ? wire.event : wire;
      if (event.kind === "resumed" && event.restore) {
        // Exercise a long-running turn without a five-minute wait.
        event.restore.elapsedMs = 345000;
        frame = JSON.stringify(wire);
      } else if (event.kind === "answer") {
        // The final duration belongs to the actor even if delivery is delayed.
        event.elapsedMs = 387654;
        frame = JSON.stringify(wire);
      }
      client.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "", undefined, { polling: 100 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await chooseModel(page);
  const prompt = page.getByRole("textbox", { name: "Message" });
  const row = page.locator("article").first();
  const clock = row.getByRole("timer");
  fixture.pause();
  await prompt.fill("Wait for a quiet reply");
  await prompt.press("Enter");
  await clock.filter({ hasText: /^Working for \d+s$/ }).waitFor();
  assert.equal(await row.locator(".answer").textContent(), "");
  assert.equal(await clock.evaluate(node => node.getAnimations().length), 0);

  await page.reload();
  await clock.filter({ hasText: /^Working for 5m \d+s$/ }).waitFor();
  const first = await clock.textContent();
  await page.waitForFunction(label => {
    const timer = document.querySelector('article [role="timer"]');
    return timer && timer.textContent !== label;
  }, first, { polling: 100 });
  assert.equal(fixture.exchanges.length, 1);
  fixture.finish("All done");
  const worked = row.getByText("Worked for 6m 27s", { exact: true });
  await worked.waitFor();
  const final = await worked.textContent();
  assert.ok(await clock.isHidden());

  fixture.requestCommands({ path: "/next.txt" });
  await prompt.fill("Another turn");
  await prompt.press("Enter");
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.waitFor();
  await page.getByText("Waiting for approval", { exact: true }).waitFor();
  assert.equal(await page.getByRole("timer").count(), 0);
  fixture.pause();
  await approval.getByRole("button", { name: "Deny" }).click();
  await page.locator("article").last().getByRole("timer").waitFor();
  assert.equal(await worked.textContent(), final);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await page.getByRole("timer").count(), 0);
  await desktop.close(true);
});
