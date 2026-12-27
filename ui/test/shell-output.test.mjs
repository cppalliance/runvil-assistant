import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

test("long Shell results start at the end, while file reads start at the beginning", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copiedValue = text; };
  });
  await chooseModel(page);
  const rows = Array.from({ length: 49 }, (_, i) => "Checking package " + (i + 1)).join("\n");
  const text = "Starting build\n" + rows + "\n" + "=".repeat(180) + "\nAll checks passed\n";
  const prompt = page.getByRole("textbox", { name: "Message" });
  await page.locator("#source").setInputFiles({
    name: "build.txt", buffer: Buffer.from(text), mimeType: "text/plain",
  });
  await page.locator("#selected").getByText("build.txt").waitFor();
  fixture.requestCommands("cat /build.txt", { path: "/build.txt" }, "printf done");
  await prompt.fill("Check the build log");
  await prompt.press("Enter");
  const approval = page.locator(".approval");
  for (const label of ["cat /build.txt", "/build.txt", "printf done"]) {
    await approval.getByText(label, { exact: true }).waitFor();
    await approval.getByRole("button", { name: "Allow once" }).click();
  }
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" done");
  await page.getByText("Hello done", { exact: true }).waitFor();
  await page.getByText(/Worked for/).click();
  await page.getByText("Ran 2 commands, read a file", { exact: true }).click();
  const shell = page.getByText(/^Ran cat \/build\.txt(?: in [1-9]\d*s)?$/);
  await shell.click();
  const output = page.locator(".output pre").first();
  const metrics = el => {
    const range = new Range();
    range.selectNodeContents(el.querySelector("code"));
    const rect = range.getBoundingClientRect();
    const viewport = el.getBoundingClientRect();
    return {
      start: rect.top >= viewport.top - 1, end: rect.bottom <= viewport.bottom + 1,
      wide: el.scrollWidth > el.clientWidth, height: el.clientHeight,
    };
  };
  await output.waitFor();
  const first = await output.evaluate(metrics);
  assert.ok(first.height <= 144 && first.wide && first.end && !first.start, JSON.stringify(first));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../shell-tail.png"), scale: "css" });
  }
  await output.press("Home");
  await page.waitForFunction(node => node.scrollTop < 0 &&
    node.scrollHeight + node.scrollTop <= node.clientHeight + 1, await output.elementHandle());
  assert.ok((await output.evaluate(metrics)).start);
  await output.press("End");
  await page.waitForFunction(node => node.scrollTop === 0, await output.elementHandle());
  await page.getByRole("button", { name: "Copy output" }).click();
  assert.equal(await page.evaluate(() => window.copiedValue), text);
  await shell.click();
  await shell.click();
  assert.ok((await output.evaluate(metrics)).end);
  await page.keyboard.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in chat" });
  await find.fill("Starting build");
  assert.equal(await page.locator("#find output").textContent(), "1 / 1 results");
  assert.ok((await output.evaluate(metrics)).start);
  await find.press("Escape");
  await page.getByText("Read · /build.txt", { exact: true }).click();
  const file = await page.locator(".output pre").nth(1).evaluate(metrics);
  assert.ok(file.start && !file.end);
  await page.getByText(/^Ran printf done(?: in [1-9]\d*s)?$/).click();
  const short = await page.locator(".output pre").last().evaluate(metrics);
  assert.ok(short.start && short.end);
  await desktop.close(true);
});
