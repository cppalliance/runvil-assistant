import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

async function interceptSaves(page) {
  await page.evaluate(async () => {
    const original = window.fetch;
    window.draftSaves = [];
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.draftSaves.push(JSON.parse(request.body));
      return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), { headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (window.draftSaves.length !== 1 || window.draftSaves[0].text !== null) throw Error("Save interception failed; chooser gestures are unsafe");
    window.draftSaves = [];
  });
}

test("chat visit history preserves draft ranges, branches and modal isolation without sending", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload();
  await page.locator("#startup").waitFor({ state: "hidden" });
  await interceptSaves(page);
  await page.setViewportSize({ width: 1121, height: 800 });
  const prompt = page.locator("#prompt");
  const range = node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection];
  for (const text of ["History alpha", "History beta", "History gamma"]) {
    await prompt.fill(text);
    await page.locator("#source").setInputFiles({ name: text + ".txt", mimeType: "text/plain", buffer: Buffer.from(text) });
    // setInputFiles dispatches change; the asynchronous reader owns the chat
    // until its payload-backed chip exists. Finish setup before leaving it.
    await page.locator("#selected").getByRole("button", { name: "Open file " + text + ".txt", exact: true }).waitFor();
    await prompt.evaluate(node => node.setSelectionRange(2, 5, "backward"));
    if (text !== "History gamma") await prompt.press("Control+n");
  }
  await page.keyboard.down("Alt"); await page.keyboard.down("ArrowLeft");
  await page.keyboard.down("ArrowLeft"); await page.keyboard.up("ArrowLeft"); await page.keyboard.up("Alt");
  assert.ok(await page.locator("#selected").getByText("History beta.txt", { exact: true }).isVisible(),
    JSON.stringify(await page.evaluate(() => ({ draft: document.querySelector("#prompt").value,
      attachments: document.querySelector("#selected").textContent, focus: document.activeElement?.outerHTML }))));
  assert.deepEqual(await prompt.evaluate(range), ["History beta", 2, 5, "backward"]);
  await prompt.press("Alt+ArrowLeft");
  assert.deepEqual(await prompt.evaluate(range), ["History alpha", 2, 5, "backward"]);
  await prompt.press("Alt+ArrowRight");
  assert.equal(await prompt.inputValue(), "History beta");
  await page.keyboard.press("Control+Shift+p");
  const query = page.locator("#command-query");
  await query.fill("Forward in chat history"); await query.press("Enter");
  await page.waitForFunction(() => document.querySelector("#prompt").value === "History gamma");
  await prompt.press("Control+n"); await prompt.press("Alt+ArrowLeft");
  assert.equal(await prompt.inputValue(), "History gamma");
  await prompt.press("Alt+ArrowLeft");
  await prompt.press("Control+n"); await prompt.fill("New history branch");
  await prompt.press("Alt+ArrowRight");
  assert.equal(await prompt.inputValue(), "New history branch");
  await prompt.press("Control+,"); await page.keyboard.press("Alt+ArrowLeft");
  assert.equal(await prompt.inputValue(), "New history branch");
  await page.keyboard.press("Escape");
  await page.locator("#settings").waitFor({ state: "hidden" });
  await prompt.press("Alt+ArrowLeft");
  assert.equal(await prompt.inputValue(), "History beta");
  if (process.env.ASSISTANT_CHAT_HISTORY_CAPTURES) {
    const directory = process.env.ASSISTANT_CHAT_HISTORY_CAPTURES;
    await mkdir(directory, { recursive: true });
    for (const theme of ["light", "dark"]) {
      await page.keyboard.press("Control+,");
      await page.getByRole("button", { name: "Appearance", exact: true }).click();
      await page.locator("#settings-theme").selectOption(theme);
      await page.keyboard.press("Escape"); await page.locator("#settings").waitFor({ state: "hidden" });
      assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
      for (const width of [1121, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await page.keyboard.press("Control+Shift+p");
        await query.fill("in chat history");
        await page.screenshot({ path: join(directory, `chat-history-${theme}-${width}.png`), scale: "css" });
        await page.keyboard.press("Escape"); await page.locator("#switcher").waitFor({ state: "hidden" });
      }
    }
  }
  assert.equal(fixture.exchanges.length, 0);
  assert.deepEqual(commands.filter(command => ["ask", "askQueued", "steer", "resume", "decide", "stop"].includes(command.kind)), []);
  assert.deepEqual(await page.evaluate(() => window.draftSaves), []);
  await desktop.close(true);
});


test("history skips archived visits and preserves pending approval across navigation and reconnect", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  const commands = [];
  let drop, connected, ready = 0, holdRecovery = false;
  const recoveryGate = Promise.withResolvers();
  t.after(() => recoveryGate.resolve());
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    drop = () => Promise.all([client.close(), server.close()]);
    client.onMessage(async frame => {
      const command = JSON.parse(frame);
      if (holdRecovery && command.recover?.length) await recoveryGate.promise;
      commands.push(command); server.send(frame);
    });
    server.onMessage(frame => { if (JSON.parse(frame).kind === "ready") { ready++; connected?.(); } client.send(frame); });
  });
  await page.reload(); await chooseModel(page); await interceptSaves(page);
  await page.setViewportSize({ width: 1121, height: 800 });
  const prompt = page.locator("#prompt");
  await prompt.fill("Retain local draft");
  await page.keyboard.press("Control+n"); await chooseModel(page);
  await prompt.fill("Archive this visit"); await prompt.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" completed"); await page.locator(".answer-actions").waitFor();
  await page.keyboard.press("Control+n"); await chooseModel(page);
  fixture.requestCommands({ path: "/history-review.txt" });
  await prompt.fill("Keep pending review"); await prompt.press("Enter");
  const approval = page.getByRole("region", { name: "Permission requested · Read", exact: true });
  await approval.getByText("/history-review.txt", { exact: true }).waitFor();
  await prompt.fill("Pending follow-up");
  const baseline = commands.length;
  await page.keyboard.press("Alt+ArrowLeft");
  await page.locator(".answer-actions").waitFor();
  await page.keyboard.press("Alt+ArrowRight");
  await approval.getByText("/history-review.txt", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Pending follow-up");
  assert.ok(await approval.evaluate(node => node === document.activeElement));
  const archived = page.getByRole("button", { name: "Archive this visit", exact: true });
  await archived.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await archived.waitFor({ state: "detached" });
  await page.keyboard.press("Alt+ArrowLeft");
  assert.equal(await prompt.inputValue(), "Retain local draft");
  await page.keyboard.press("Alt+ArrowRight");
  await approval.getByText("/history-review.txt", { exact: true }).waitFor();
  const work = frames => frames.filter(command => ["ask", "askQueued", "steer", "resume", "decide", "stop"].includes(command.kind));
  assert.deepEqual(work(commands.slice(baseline)), []);
  const priorReady = ready;
  const reconnected = new Promise(resolve => { connected = resolve; });
  holdRecovery = true;
  await drop(); await page.getByText("Reconnecting…", { exact: true }).waitFor();
  recoveryGate.resolve(); await reconnected;
  // The connection banner owns background approvals only. For the current
  // approval, empty status means online; the exact live card remains below.
  await page.waitForFunction(() => document.querySelector("#connection").textContent === "");
  assert.ok(ready > priorReady);
  await approval.getByText("/history-review.txt", { exact: true }).waitFor();
  const afterReconnect = commands.length;
  await page.keyboard.press("Alt+ArrowLeft");
  assert.equal(await prompt.inputValue(), "Retain local draft");
  await page.keyboard.press("Alt+ArrowRight");
  await approval.getByText("/history-review.txt", { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Pending follow-up");
  assert.deepEqual(work(commands.slice(afterReconnect)), []);
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});
