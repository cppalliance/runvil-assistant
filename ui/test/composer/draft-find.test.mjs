import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

test("Find selects every exact draft occurrence in view, preserves native Undo and contains held keys", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await chooseModel(page);
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message", exact: true });
  await editor.fill("Start work"); await editor.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await editor.fill("Keep waiting"); await editor.press("Control+Enter");
  const waiting = page.locator("#follow-ups").getByText("Keep waiting", { exact: true });
  await waiting.waitFor();
  const effects = () => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));
  const baseline = effects().length;
  await page.locator("#source").setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Retained attachment") });
  const attachment = page.locator("#selected").getByText("draft.txt", { exact: true });
  await attachment.waitFor();
  const draft = Array.from({ length: 145 }, () => "staging").join("\n");
  await editor.fill(draft); await editor.press("Control+End"); await page.keyboard.type("Z");
  await editor.press("Control+Shift+e");
  assert.ok(await editor.evaluate(node => typeof node.createValueRange === "function"), "This acceptance run requires native textarea range geometry");
  await editor.evaluate(node => { node.setSelectionRange(0, 0); node.scrollTop = 0; });
  const opener = page.getByRole("button", { name: "Find in draft", exact: true });
  await opener.click();
  const panel = page.getByRole("dialog", { name: "Find in draft", exact: true });
  const query = panel.getByRole("combobox", { name: "Text to find", exact: true });
  await query.fill("staging");
  assert.equal(await panel.getByRole("option").count(), 100);
  assert.equal(await page.locator("#draft-find-count").textContent(), "Showing 1–100 of 145 matches");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../draft-find-wide.png"), scale: "css" });
  }
  assert.ok(await panel.getByRole("button", { name: "Previous matches" }).isDisabled());
  await panel.getByRole("button", { name: "Next matches" }).click();
  assert.equal(await panel.getByRole("option").count(), 45);
  assert.ok(await panel.getByRole("button", { name: "Next matches" }).isDisabled());
  for (let i = 0; i < 31; i++) await query.press("ArrowDown");
  await page.keyboard.down("Enter");
  await panel.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd]), [131 * 8, 131 * 8 + 7]);
  assert.ok(await editor.evaluate(node => node === document.activeElement));
  // The native textarea's selected line must lie inside its actual scrollport,
  // not merely have the correct DOM selection offsets.
  const visible = await editor.evaluate(node => {
    const style = getComputedStyle(node), line = parseFloat(style.lineHeight);
    const top = parseFloat(style.paddingTop) + 131 * line;
    return { top, bottom: top + line, scroll: node.scrollTop, height: node.clientHeight };
  });
  assert.ok(visible.scroll <= visible.top && visible.bottom <= visible.scroll + visible.height, JSON.stringify(visible));
  t.diagnostic("Occurrence 132 native textarea visibility: " + JSON.stringify(visible));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../draft-find-selection.png"), scale: "css" });
  }
  await page.keyboard.type("X");
  assert.equal(await editor.inputValue(), draft.slice(0, 131 * 8) + "X" + draft.slice(131 * 8 + 7) + "Z");
  await editor.press("Control+z");
  assert.equal(await editor.inputValue(), draft + "Z");
  await editor.press("Control+z");
  assert.equal(await editor.inputValue(), draft);
  assert.ok(await attachment.isVisible()); assert.ok(await waiting.isVisible());
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(effects().length, baseline);

  await editor.evaluate(node => { node.setSelectionRange(8, 15, "backward"); node.scrollTop = 80; });
  const before = await editor.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection, node.scrollTop]);
  await opener.click(); assert.equal(await query.inputValue(), "staging");
  await query.fill("missing"); await query.press("Enter"); assert.ok(await panel.isVisible());
  await page.keyboard.down("Escape"); await page.keyboard.down("Escape"); await page.keyboard.up("Escape");
  assert.equal(await page.locator("#expand-prompt").getAttribute("aria-expanded"), "true");
  assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd, node.selectionDirection, node.scrollTop]), before);
  assert.ok(await page.getByRole("button", { name: "Stop", exact: true }).isVisible());

  await page.setViewportSize({ width: 390, height: 700 });
  await opener.click(); await query.fill("staging");
  for (const control of [query, page.locator("#draft-find-count"), panel.getByRole("button", { name: "Previous matches" }),
    panel.getByRole("button", { name: "Next matches" }), panel.getByRole("button", { name: "Cancel", exact: true })]) {
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 700, JSON.stringify(box));
  }
  assert.ok(await page.locator("#draft-find-results").evaluate(node => node.scrollHeight > node.clientHeight));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../draft-find-narrow.png"), scale: "css" });
  }
  await query.dispatchEvent("compositionstart");
  await query.press("Enter"); await query.press("Escape"); assert.ok(await panel.isVisible());
  await query.dispatchEvent("compositionend");
  for (const key of ["Control+Enter", "Shift+Enter", "Alt+Enter"]) { await query.press(key); assert.ok(await panel.isVisible()); }
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await editor.inputValue(), draft);
  assert.ok(await attachment.isVisible()); assert.ok(await waiting.isVisible());
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(effects().length, baseline);

  await page.locator("#follow-ups").getByRole("button", { name: "Queued message actions" }).click();
  await page.locator("#follow-ups").getByRole("menuitem", { name: "Edit message", exact: true }).click();
  assert.ok(await opener.isDisabled());
  await page.getByRole("button", { name: "Cancel edit", exact: true }).click();
  assert.ok(await opener.isEnabled()); assert.equal(await editor.inputValue(), draft);
  await opener.click(); await query.fill("staging");
  await editor.evaluate(node => {
    node.value = "A replacement draft"; node.setSelectionRange(3, 3);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await panel.waitFor({ state: "hidden" });
  assert.deepEqual(await editor.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ["A replacement draft", 3, 3]);
  assert.equal(effects().length, baseline);
  const wrapped = "İ 😀 " + "word ".repeat(1800) + "wrapped staging target";
  await editor.fill(wrapped); await editor.evaluate(node => { node.setSelectionRange(0, 0); node.scrollTop = 0; });
  await opener.click(); await query.fill("wrapped staging target");
  await panel.getByRole("option").click();
  const nativeVisibility = await editor.evaluate(node => {
    const range = node.createValueRange(node.selectionStart, node.selectionEnd);
    try {
      const hit = range.getClientRects()[0], box = node.getBoundingClientRect();
      return { selected: node.value.slice(node.selectionStart, node.selectionEnd), visible: !!hit && hit.top >= box.top && hit.bottom <= box.bottom,
        scroll: node.scrollTop };
    } finally { range.disconnect(); }
  });
  assert.equal(nativeVisibility.selected, "wrapped staging target");
  assert.ok(nativeVisibility.visible && nativeVisibility.scroll > 0, JSON.stringify(nativeVisibility));
  assert.ok(await attachment.isVisible()); assert.ok(await waiting.isVisible());
  assert.equal(effects().length, baseline);
  t.diagnostic("Wrapped Unicode-prefix selection: " + JSON.stringify(nativeVisibility));
  fixture.finish(" finished");
  await desktop.close(true);
});

test("seeded, filled and typed searches preserve earlier native draft Undo on accept and Cancel", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { launch } = await session(t), desktop = await launch(), { page } = desktop;
  await chooseModel(page);
  const editor = page.locator("#prompt"), query = page.locator("#draft-find-query");
  for (const mode of ["seed", "fill", "typing", "cancel"]) {
    await page.reload(); await editor.fill("staging"); await editor.press("Control+End"); await page.keyboard.type("Z");
    await editor.evaluate((node, seeded) => node.setSelectionRange(0, seeded ? 7 : 0), mode === "seed");
    await editor.press("Control+Shift+e"); await page.locator("#find-draft").click();
    if (mode === "fill") await query.fill("staging");
    if (mode === "typing" || mode === "cancel") await query.pressSequentially("staging");
    if (mode === "cancel") await page.locator("#draft-find-cancel").click();
    else await query.press("Enter");
    assert.equal(await editor.inputValue(), "stagingZ");
    assert.deepEqual(await editor.evaluate(node => [node.selectionStart, node.selectionEnd]), mode === "cancel" ? [0, 0] : [0, 7]);
    await editor.press("Control+z"); assert.equal(await editor.inputValue(), "staging", mode + " must not add a draft Undo step");
    t.diagnostic(mode + ": first draft Undo removed the edit made before Find");
  }
  await desktop.close(true);
});
