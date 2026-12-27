import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "./desktop.mjs";

test("allow later Shell commands in one turn while file reads and the next turn still ask", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const decisions = [];
  const release = Promise.withResolvers();
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let waiting = false;
    server.onMessage(async frame => {
      const event = JSON.parse(frame);
      if (event.kind === "output" && event.step === 2) waiting = true;
      if (waiting) await release.promise;
      client.send(frame);
    });
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "decide") decisions.push(command.step);
      server.send(frame);
    });
  });
  // Record even briefly actionable cards between a command and its output.
  await page.addInitScript(() => {
    window.offeredCommands = new Set();
    new MutationObserver(() => {
      for (const split of document.querySelectorAll(".command-approval")) {
        window.offeredCommands.add(split.closest(".approval").querySelector("pre").textContent);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const offered = () => page.evaluate(() => [...window.offeredCommands]);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await chooseModel(page);
  await page.setViewportSize({ width: 390, height: 720 });
  const prompt = page.getByRole("textbox", { name: "Message" });
  const command = page.getByRole("region", { name: "Command approval" });
  const options = page.getByRole("button", { name: "Approval options" });
  const menu = command.getByRole("menu", { name: "Approval options" });
  const once = menu.getByRole("menuitem", { name: "Allow once" });
  const grant = menu.getByRole("menuitem", { name: "Allow commands for this turn", exact: true });
  const read = page.getByRole("region", { name: "File read approval" });
  const answer = page.locator(".answer").last();

  await page.locator("#source").setInputFiles({
    name: "sample.txt", mimeType: "text/plain", buffer: Buffer.from("seed\n"),
  });
  await page.locator("#selected").getByText("sample.txt").waitFor();
  const write = "echo first >> /sample.txt";
  fixture.requestCommands(write, "cat /sample.txt", { path: "/sample.txt" });
  await prompt.fill("Check this file");
  await prompt.press("Enter");
  await command.getByText(write, { exact: true }).waitFor();
  await options.click();
  await once.waitFor();
  assert.ok(await once.evaluate(node => node === document.activeElement));
  await menu.getByText(/read and modify temporary copies.*send results to the model.*cannot access folders/).waitFor();
  const box = await menu.boundingBox();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 720);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../command-grant.png"), scale: "css" });
  }
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await options.evaluate(node => node === document.activeElement));
  assert.deepEqual(decisions, []);
  await page.keyboard.press("Enter");
  await once.waitFor();
  assert.ok(await once.evaluate(node => node === document.activeElement));
  await page.keyboard.press("ArrowDown");
  assert.ok(await grant.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Enter");
  const running = page.getByRole("region", { name: "Running command", exact: true });
  await running.getByText("cat /sample.txt", { exact: true }).waitFor();
  await running.getByText(/Allowed for this turn/).waitFor();
  assert.equal(await running.getByRole("button").count(), 0);
  release.resolve();
  await read.getByText("/sample.txt", { exact: true }).waitFor();
  assert.equal(await options.count(), 0);
  assert.deepEqual(await offered(), [write]);
  assert.deepEqual(decisions, [1]);

  // Reload during a separate approval. The grant survives inside the active turn.
  await page.reload();
  await read.getByText("/sample.txt", { exact: true }).waitFor();
  assert.equal(await options.count(), 0);
  assert.deepEqual(await offered(), []);
  fixture.requestCommands("printf continued");
  await read.getByRole("button", { name: "Deny" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(await offered(), []);
  assert.deepEqual(decisions, [1, 3]);
  const results = fixture.exchanges[2].messages.filter(m => m.role === "tool");
  assert.equal(results.length, 4);
  assert.match(results[1].content, /seed\nfirst/);
  assert.match(results[2].content, /declined this file read/);
  assert.match(results[3].content, /continued/);
  fixture.finish(" checked");
  await answer.getByText("Hello checked", { exact: true }).waitFor();
  await page.getByText(/^Worked for /).click();
  await page.getByText("Ran 2 commands", { exact: true }).click();
  await page.getByText(/^Ran cat \/sample\.txt(?: in [1-9]\d*s)?$/).click();
  await page.getByText(/Allowed for this turn/).first().waitFor();
  await page.locator(".output").getByText("seed first", { exact: true }).waitFor();

  // Switching chats dismisses the menu but leaves the original question open.
  fixture.requestCommands("printf continued");
  await prompt.fill("Run it again");
  await prompt.press("Enter");
  await command.getByText("printf continued", { exact: true }).waitFor();
  await options.click();
  const stale = await grant.elementHandle();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await prompt.fill("Keep this draft");
  const jump = page.getByRole("button", { name: "Command approval · Ctrl+Alt+A", exact: true });
  await jump.waitFor();
  assert.equal(await jump.getAttribute("aria-keyshortcuts"), "Control+Alt+A");
  assert.ok(await jump.evaluate(node => node.getBoundingClientRect().right <= innerWidth));
  await jump.click();
  assert.ok(await command.evaluate(node => node === document.activeElement));
  assert.ok(await jump.isHidden());
  assert.deepEqual(decisions, [1, 3]);
  assert.ok(await menu.isHidden());
  await stale.evaluate(item => item.click());
  await options.click();
  await grant.waitFor();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(await page.locator(".command-approval").count(), 0);

  // Even when the retry asks about the same command, the stopped menu has expired.
  fixture.requestCommands("printf continued", "echo last");
  assert.equal(await prompt.inputValue(), "Run it again");
  await prompt.press("Enter");
  await command.getByText("printf continued", { exact: true }).waitFor();
  await options.click();
  await stale.evaluate(item => item.click());
  await stale.dispose();
  await once.click();
  await command.getByText("echo last", { exact: true }).waitFor();
  await command.getByRole("button", { name: "Deny" }).click();
  await answer.getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(decisions, [1, 3, 1, 2]);
  fixture.finish(" done");
  await answer.getByText("Hello done", { exact: true }).waitFor();
  await desktop.close(true);
});
