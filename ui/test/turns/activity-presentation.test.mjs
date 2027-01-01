import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("activity outcomes, execution durations and exact output remain readable across themes and widths", {
  skip: process.platform !== "win32", timeout: 85000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const outputs = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    server.onMessage(frame => {
      const envelope = JSON.parse(frame);
      if (envelope.kind === "turn" && envelope.event.kind === "output") outputs.push(envelope.event);
      client.send(frame);
    });
  });
  await page.reload(); await chooseModel(page);
  await page.locator("#source").setInputFiles({ name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("Public <script>literal()</script>\n雪\tend\n") });
  // A missing file is a completed Read diagnostic. Missing dynamic-tool
  // dispatch is a genuine is_error reply, independent of its public text.
  fixture.requestCommands({ path: "/report.txt", offset: 1, limit: 20 }, { name: "CallDynamicTool", args: { toolName: "missing" } }, { path: "/report.txt", offset: 1, limit: 1 });
  await page.locator("#prompt").fill("Review activity results"); await page.locator("#send").click();
  for (const [path, choice] of [["/report.txt", "Allow once"], ["/report.txt", "Deny"]]) {
    const card = page.locator(".approval");
    await card.getByText(path, { exact: true }).waitFor();
    await card.getByRole("button", { name: choice, exact: true }).click();
  }
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" reviewed"); await page.locator(".answer-actions").waitFor();
  assert.deepEqual(outputs.map(event => event.outcome), ["completed", "failed", "declined"]);
  const article = page.locator("article").last();
  await article.locator("details.history > summary").first().click();
  for (const label of ["Failed · CallDynamicTool", "Declined · Read"]) {
    const row = article.getByText(label, { exact: true });
    assert.ok(await row.isVisible());
    assert.equal(await row.evaluate(node => node.parentElement.open), false);
    await row.press("Enter");
  }
  await article.locator(".tool-group > summary").click();
  await article.getByText("Completed · Read", { exact: true }).press("Enter");
  const results = article.locator(".shell-result");
  assert.deepEqual(await results.locator(".output-status").allTextContents(), ["Completed", "Failed", "Declined"]);
  assert.equal(await results.nth(2).locator(".output-duration").count(), 0);
  assert.equal(await results.nth(0).locator(".output-duration").getAttribute("title"), "Tool execution time; excludes approval wait");
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.activityCopy = text; }; });
  await results.nth(0).getByRole("button", { name: "Copy output", exact: true }).click();
  assert.equal(await page.evaluate(() => window.activityCopy), outputs[0].text);
  await results.nth(0).getByRole("button", { name: "View output in Files", exact: true }).click();
  assert.equal(await page.locator("#file-source").textContent(), outputs[0].text);
  assert.equal(await page.locator("#file-source *").count(), 0);
  await page.locator("#file-viewer").getByRole("button", { name: "Close tab", exact: true }).click();
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      const geometry = await article.locator(".tool-group > details").evaluate(node => ({
        indent: getComputedStyle(node).paddingInlineStart,
        icon: getComputedStyle(node.querySelector("summary"), "::before").width,
        label: getComputedStyle(node.querySelector("summary")).fontSize,
        code: getComputedStyle(node.querySelector("code")).fontSize,
      }));
      assert.deepEqual(geometry, { indent: "24px", icon: "16px", label: "13px", code: "12px" });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await article.locator(".tool-group").scrollIntoViewIfNeeded();
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `activity-presentation-${theme}-${width}.png`), scale: "css" });
    }
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await article.locator(".tool-group > summary").evaluate(node => getComputedStyle(node, "::after").transitionDuration), "0s");
  const requests = fixture.exchanges.length;
  await page.reload(); await page.locator(".answer-actions").waitFor();
  assert.equal(fixture.exchanges.length, requests);
  assert.equal(await page.locator(".output-status").count(), 3);
  await desktop.close(true);
});
