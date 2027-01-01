import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 75000 };
const label = "Save code as a file…";

async function interceptSaves(page) {
  await page.evaluate(async () => {
    const original = window.fetch;
    window.codeSaves = [];
    window.saveOutcome = "noSelection";
    window.holdSave = false;
    const response = kind => kind === "unconfirmed"
      ? new Response("Lost save reply", { headers: { "Tauri-Response": "error" } })
      : new Response(JSON.stringify({ kind }), { headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } });
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.codeSaves.push(JSON.parse(request.body));
      if (window.holdSave) return new Promise(resolve => { window.finishCodeSave = kind => resolve(response(kind)); });
      return Promise.resolve(response(window.saveOutcome));
    };
    // Invalid arguments remain harmless if the transport changes. Prove the
    // interception before any gesture can send real text to a native chooser.
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (window.codeSaves.length !== 1 || window.codeSaves[0].text !== null) throw Error("Save interception failed; no chooser gestures are safe");
    window.codeSaves = [];
  });
}

async function finish(page, fixture, prompt, answer, partial = false) {
  await page.locator("#prompt").fill(prompt); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(answer, undefined, partial ? "length" : undefined);
  await page.locator(".answer-actions").last().waitFor();
}

async function releaseSave(page, result = "saved") {
  await page.evaluate(async kind => {
    window.holdSave = false;
    window.finishCodeSave(kind);
    await new Promise(resolve => requestAnimationFrame(resolve));
  }, result);
}

test("completed code saves exact captured text with safe filenames and explicit outcome recovery", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page); await interceptSaves(page);
  const text = "const 雪 = '<script>literal</script>';  \r\n\tkeepSpaces();";
  await page.locator("#prompt").fill("Code export examples"); await page.locator("#send").click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.preview("\n\n```TS\n" + text + "\n```");
  await page.locator(".answer .snippet").waitFor();
  assert.equal(await page.getByRole("button", { name: label, exact: true }).count(), 0);
  fixture.finish("\n\n```../private.ps1\nunknown();\n```\n\n```\n```");
  await page.locator(".answer-actions").waitFor();
  const saves = page.locator(".answer").getByRole("button", { name: label, exact: true });
  assert.equal(await saves.count(), 3);
  assert.deepEqual(await page.locator(".answer .snippet-bar > span:first-child").allTextContents(), ["TypeScript", "../private.ps1", ""]);
  const prompt = page.locator("#prompt");
  await prompt.fill("Preserve this draft"); await prompt.evaluate(node => node.setSelectionRange(2, 8, "backward"));
  const draft = await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  await saves.first().press("Enter");
  const notice = page.locator(".toast").filter({ hasText: /save|saved|Saving/ });
  await notice.getByText("No file was selected; nothing was saved.", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.codeSaves), [{ text, suggestedName: "code.ts" }]);
  for (const [outcome, message] of [["writeFailed", /Choose a writable destination/], ["unconfirmed", /Check the chosen file/], ["saved", /Copy saved/]]) {
    await page.evaluate(kind => { window.saveOutcome = kind; }, outcome);
    await notice.getByRole("button", { name: "Save again…" }).click();
    await notice.getByText(message).waitFor();
  }
  assert.deepEqual(await page.evaluate(() => window.codeSaves), Array(4).fill({ text, suggestedName: "code.ts" }));
  await saves.nth(1).click(); await page.waitForFunction(() => window.codeSaves.length === 5);
  await saves.nth(2).press("Space"); await page.waitForFunction(() => window.codeSaves.length === 6);
  assert.deepEqual(await page.evaluate(() => window.codeSaves.slice(4)), [
    { text: "unknown();", suggestedName: "code.txt" }, { text: "", suggestedName: "code.txt" },
  ]);
  assert.deepEqual(await prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]), draft);
  assert.equal(fixture.exchanges.length, 1);
  await page.reload(); await saves.first().waitFor(); await interceptSaves(page);
  await saves.first().click(); await page.waitForFunction(() => window.codeSaves.length === 1);
  assert.deepEqual(await page.evaluate(() => window.codeSaves[0]), { text, suggestedName: "code.ts" });
  await finish(page, fixture, "Incomplete example", "\n\n```js\nunfinished();\n```", true);
  assert.equal(await page.locator(".answer").last().getByRole("button", { name: label, exact: true }).count(), 0);
  await page.reload(); await page.getByText(/Worked for .*Incomplete/).waitFor();
  assert.equal(await page.locator(".answer").last().getByRole("button", { name: label, exact: true }).count(), 0);
  await desktop.close(true);
});

test("chat changes, Files full view and expanded composer permanently retire pending code-save feedback", options, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page); await interceptSaves(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  await finish(page, fixture, "Code lifetime", "\n\n```js\noriginal();\n```");
  const save = page.locator(".answer").getByRole("button", { name: label, exact: true });
  const notice = page.locator(".toast").filter({ hasText: /save|saved|Saving/ });
  let count = 0;
  for (const transition of ["selection", "files", "composer"]) {
    await page.evaluate(() => { window.holdSave = true; });
    await save.click(); await page.waitForFunction(expected => window.codeSaves.length === expected, ++count);
    if (transition === "selection") {
      await page.locator("#create").click();
      await page.locator("nav .chat").filter({ hasText: "Code lifetime" }).click();
    } else if (transition === "files") {
      await page.getByRole("button", { name: "View code in Files", exact: true }).click();
      await page.getByRole("button", { name: "Enter full view", exact: true }).click();
      assert.ok(await page.locator("main").evaluate(node => node.inert));
      await page.keyboard.press("Control+Alt+b");
    } else {
      await page.locator("#expand-prompt").click();
      assert.equal(await page.locator("#expand-prompt").getAttribute("aria-expanded"), "true");
      await page.locator("#expand-prompt").click();
    }
    await releaseSave(page, "writeFailed");
    assert.ok(await notice.isHidden(), transition + " cannot revive notice or retry");
  }
  await page.evaluate(() => { window.saveOutcome = "writeFailed"; });
  await save.click(); await notice.getByText(/Choose a writable destination/).waitFor();
  await page.locator("#current").click();
  await page.getByRole("menuitem", { name: "Save loaded chat as Markdown…", exact: true }).click();
  await page.waitForFunction(() => window.codeSaves.at(-1)?.suggestedName === "conversation.md");
  const conversation = await page.evaluate(() => window.codeSaves.at(-1));
  await page.locator("#expand-prompt").click();
  await notice.getByText(/Choose a writable destination/).waitFor();
  await notice.getByRole("button", { name: "Save again…" }).click();
  await page.waitForFunction(() => window.codeSaves.length === 6);
  assert.deepEqual(await page.evaluate(() => window.codeSaves.at(-1)), conversation);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
