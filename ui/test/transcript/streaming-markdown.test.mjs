import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("streamed Markdown stays readable and safe through replay, scrolling, and final completion", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  let drop;
  let resolveReplay;
  const replayed = new Promise(resolve => { resolveReplay = resolve; });
  let observePreview = () => {};
  const previewArrival = text => new Promise(resolve => {
    observePreview = preview => { if (preview.includes(text)) resolve(); };
  });
  const sent = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    drop = () => Promise.all([client.close(), server.close()]);
    client.onMessage(frame => { sent.push(JSON.parse(frame)); server.send(frame); });
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      if (wire.kind === "resumed") resolveReplay();
      client.send(frame);
      if (wire.kind === "turn" && wire.event.kind === "preview") observePreview(wire.event.text);
    });
  });
  await page.reload();
  await chooseModel(page);
  await page.locator("#prompt").fill("Explain streaming Markdown with a list and an unfinished code example");
  await page.locator("#send").click();
  const answer = page.locator(".answer");
  await answer.getByText("Hello", { exact: true }).waitFor();
  let code = "const snow = '<script>literal</script>';  \n\tkeepSpaces();";
  fixture.preview("\n\n# Streaming answer\n\n- **Readable** list\n- Another item\n\n```ts\n" + code);
  await answer.getByRole("heading", { name: "Streaming answer" }).waitFor();
  assert.equal(await answer.locator("li").count(), 2);
  assert.equal(await answer.locator("strong").textContent(), "Readable");
  assert.equal(await answer.locator("pre code").textContent(), code);
  assert.equal(await answer.locator("script, img, iframe").count(), 0);
  assert.equal(await answer.getByRole("button").count(), 0, "Code actions wait for an authoritative Reply");
  await answer.locator("pre code").evaluate(node => {
    const range = document.createRange(); range.selectNodeContents(node);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
  });
  const selectedDelta = previewArrival("selection preserved");
  fixture.preview("\n// selection preserved");
  await selectedDelta;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => getSelection().toString()), code);
  assert.equal(await answer.locator("pre code").textContent(), code);
  await page.evaluate(() => getSelection().removeAllRanges());
  code += "\n// selection preserved";
  await page.waitForFunction(code => document.querySelector(".answer pre code")?.textContent === code, code);
  await answer.locator("pre").focus();
  const focusedDelta = previewArrival("keyboard reader preserved");
  fixture.preview("\n// keyboard reader preserved");
  await focusedDelta;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await answer.locator("pre").evaluate(node => node === document.activeElement), true);
  assert.equal(await answer.locator("pre code").textContent(), code);
  await page.locator("#prompt").focus();
  code += "\n// keyboard reader preserved";
  await page.waitForFunction(code => document.querySelector(".answer pre code")?.textContent === code, code);

  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 758 });
      assert.ok(await answer.locator(".snippet").isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({
        path: join(process.env.ASSISTANT_SCREENSHOT, `streaming-markdown-${theme}-${width}.png`), scale: "css",
      });
    }
  }
  await page.setViewportSize({ width: 1121, height: 758 });
  await drop();
  await replayed;
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "");
  await answer.getByRole("heading", { name: "Streaming answer" }).waitFor();
  assert.equal(await answer.locator("pre code").textContent(), code);
  assert.equal(await answer.getByRole("heading", { name: "Streaming answer" }).count(), 1);
  assert.equal(sent.filter(command => command.kind === "ask").length, 1);
  assert.equal(fixture.exchanges.length, 1);

  fixture.preview("\n```\n\n" + Array.from({ length: 60 }, (_, i) => `Reading paragraph ${i}.\n\n`).join(""));
  await answer.getByText("Reading paragraph 59.", { exact: true }).waitFor();
  const transcript = page.locator("#transcript");
  await transcript.evaluate(node => { node.scrollTop = 100; });
  const before = await transcript.evaluate(node => node.scrollTop);
  fixture.preview("Still streaming at the bottom.\n\n");
  await answer.getByText("Still streaming at the bottom.", { exact: true }).waitFor();
  assert.ok(Math.abs(await transcript.evaluate(node => node.scrollTop) - before) <= 1, "A deferred preview must not steal the reading position");
  fixture.finish("**Finished** without a delayed preview overwrite.");
  await page.locator(".answer-actions").waitFor();
  await answer.getByText("Finished", { exact: true }).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await answer.locator("pre code").textContent(), code);
  assert.equal(await answer.getByText("Finished", { exact: true }).count(), 1);
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.streamCopy = text; }; });
  await answer.getByRole("button", { name: "Copy code", exact: true }).click();
  assert.equal(await page.evaluate(() => window.streamCopy), code);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
