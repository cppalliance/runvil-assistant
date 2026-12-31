import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 90000 };
const title = "Copy last completed answer";
const effects = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer", "previewFile"].includes(command.kind));
function paletteControls(page) {
  const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
  const query = palette.getByRole("combobox", { name: "Search commands" });
  const open = async () => {
    await page.locator("#prompt").focus(); await page.keyboard.press("Control+Shift+p"); await palette.waitFor();
    await query.fill(title);
  };
  const choose = async () => {
    // A stale choice refreshes the palette, including its query and selection.
    await query.fill(title);
    await palette.getByRole("option").getByText(title, { exact: true }).waitFor();
    await query.press("Enter"); await palette.waitFor({ state: "hidden" });
  };
  return { palette, query, open, choose };
}
async function clipboard(page) {
  await page.evaluate(() => {
    window.answerCopies = [];
    navigator.clipboard.writeText = text => {
      if (window.answerCopyBlocked) return Promise.reject(Error("Clipboard unavailable"));
      window.answerCopies.push(text);
      return window.answerCopyDelayed ? new Promise(resolve => { window.finishAnswerCopy = resolve; }) : Promise.resolve();
    };
  });
}

test("palette copies the last completed history answer, preserves a rich draft on cancel and retries clipboard failure", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), notice = page.locator("#copy-notice");
  const { palette, query, open, choose } = paletteControls(page);
  await clipboard(page); await open();
  await palette.getByText("No matching commands", { exact: true }).waitFor();
  await query.press("Escape"); await palette.waitFor({ state: "hidden" });
  const exact = "Hello\r\n\r\n# 雪 🙂\r\n\r\n```text\r\n\tkeep spaces  \r\n```\r\n<script>literal</script>\r\n ";
  await prompt.fill("Original complete reply"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(exact.slice("Hello".length)); await page.locator(".answer-actions").waitFor();
  await prompt.fill("A later partial reply"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" unfinished", undefined, "length");
  await page.getByText(/Worked for .*Incomplete/).waitFor();
  await page.reload(); await page.locator(".answer-actions").nth(1).waitFor(); await clipboard(page);
  await prompt.fill("Keep my rich follow-up draft");
  await page.locator("#source").setInputFiles({ name: "kept.txt", mimeType: "text/plain", buffer: Buffer.from("Unsent private context") });
  const attachment = page.getByRole("button", { name: "Open file kept.txt", exact: true }); await attachment.waitFor();
  await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(5, 12, "backward"));
  const draft = await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  const baseline = effects(commands).length;
  await open(); await query.press("Escape"); await palette.waitFor({ state: "hidden" });
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), draft);
  assert.deepEqual(await page.evaluate(() => window.answerCopies), []);
  await page.evaluate(() => { window.answerCopyBlocked = true; }); await open(); await choose();
  await page.waitForFunction(() => /fail/iu.test(document.querySelector("#copy-notice").textContent));
  assert.deepEqual(await page.evaluate(() => window.answerCopies), []);
  await page.evaluate(() => { window.answerCopyBlocked = false; }); await open(); await choose();
  await page.waitForFunction(() => window.answerCopies.length === 1);
  assert.deepEqual(await page.evaluate(() => window.answerCopies), [exact]);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), draft);
  assert.ok(await attachment.isVisible()); assert.equal(effects(commands).length, baseline);
  assert.equal(fixture.exchanges.length, 2);

  await page.evaluate(() => { window.answerCopyDelayed = true; }); await open(); await choose();
  await page.waitForFunction(() => typeof window.finishAnswerCopy === "function");
  await page.locator("#create").click(); await prompt.fill("New chat draft");
  assert.equal(await notice.textContent(), "");
  await page.evaluate(() => { window.finishAnswerCopy(); });
  await open(); await palette.getByText("No matching commands", { exact: true }).waitFor();
  assert.equal(await notice.textContent(), "");
  await query.press("Escape"); await palette.waitFor({ state: "hidden" });
  assert.equal(await prompt.inputValue(), "New chat draft");
  assert.deepEqual(await page.evaluate(() => window.answerCopies), [exact, exact]);
  assert.equal(effects(commands).length, baseline); assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});

test("a completion while the palette is open invalidates the visible copy choice before a fresh explicit selection", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page); await clipboard(page);
  const prompt = page.locator("#prompt"), { palette, query, open, choose } = paletteControls(page);
  await prompt.fill("Earlier completed response"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" earlier source"); await page.locator(".answer-actions").waitFor();
  await prompt.fill("A newer response"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await prompt.fill("Do not send this draft"); await prompt.evaluate(node => node.setSelectionRange(3, 8));
  await open(); await palette.getByRole("option").getByText(title, { exact: true }).waitFor();
  fixture.finish(" newer source\r\n"); await page.locator(".answer-actions").nth(1).waitFor();
  await query.press("Enter"); assert.equal(await palette.isVisible(), true);
  assert.deepEqual(await page.evaluate(() => window.answerCopies), []);
  await choose(); await page.waitForFunction(() => window.answerCopies.length === 1);
  assert.deepEqual(await page.evaluate(() => window.answerCopies), ["Hello newer source\r\n"]);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["Do not send this draft", 3, 8]);
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});
