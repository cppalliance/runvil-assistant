import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const effects = commands => commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer"].includes(command.kind));

test("Cancel edit restores the original queue and rich draft after changes, chat switching and an empty edit", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), selected = page.locator("#selected"), quotes = page.locator("#quotes");
  const list = page.getByRole("region", { name: "Queued messages" });
  const cancel = page.getByRole("button", { name: "Cancel edit", exact: true });
  const picker = page.getByRole("dialog", { name: "Plugins for this chat" });
  const attach = async (name, contents) => {
    await page.locator("#source").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(contents) });
    await selected.getByText(name, { exact: true }).waitFor();
  };
  const add = async text => { await prompt.fill(text); await prompt.press("Control+Enter"); };
  const edit = async index => {
    await list.getByRole("button", { name: "Queued message actions" }).nth(index).click();
    await list.getByRole("menuitem", { name: "Edit message", exact: true }).click();
    await cancel.waitFor();
  };
  const order = () => list.locator("li > span").allTextContents();
  const draft = () => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  assert.equal(await cancel.isVisible(), false);
  await prompt.fill("Keep working"); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  await add("Neighbor"); await attach("original.txt", "Original queued context"); await add("Original"); await add("Later");
  await list.getByRole("button", { name: "Pause queue", exact: true }).click();
  await attach("private.txt", "Private saved passage");
  await selected.getByRole("button", { name: "Open file private.txt", exact: true }).click();
  const panel = page.locator("#file-viewer"), source = panel.locator("#file-source");
  await source.click({ position: { x: 8, y: 8 } });
  await source.evaluate(pre => window.getSelection().setBaseAndExtent(pre.firstChild, 0, pre.firstChild, pre.textContent.length));
  await page.locator("#add-quote").click();
  await panel.getByRole("textbox", { name: "Note", exact: true }).press("Enter");
  await page.locator("#toggle-panel").click();
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  await picker.getByRole("button", { name: "None", exact: true }).click(); await page.keyboard.press("Escape");
  await prompt.fill("Private follow-up draft"); await prompt.evaluate(node => node.setSelectionRange(2, 9, "backward"));
  const saved = await draft(), savedQuotes = await quotes.textContent(), baseline = effects(commands).length;
  const restored = async () => {
    assert.deepEqual(await draft(), saved);
    assert.ok(await selected.getByText("private.txt", { exact: true }).isVisible());
    assert.equal(await selected.getByText("original.txt", { exact: true }).count(), 0);
    assert.equal(await selected.getByText("discard.txt", { exact: true }).count(), 0);
    assert.equal(await quotes.textContent(), savedQuotes);
    assert.equal(await cancel.isVisible(), false);
  };
  await edit(1); assert.equal(await prompt.inputValue(), "Original");
  await prompt.fill("Changed queued text"); await attach("discard.txt", "Discard this edit attachment");
  await page.locator("#create").click(); await prompt.fill("Independent chat draft");
  assert.equal(await cancel.isVisible(), false);
  await page.getByRole("button", { name: "Keep working", exact: true }).click();
  assert.equal(await prompt.inputValue(), "Changed queued text");
  await list.getByRole("button", { name: "Delete queued message 1", exact: true }).click();
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../queue-cancel.png"), scale: "css" });
  await cancel.click(); await restored();
  assert.deepEqual(await order(), ["original.txt · Original", "Later"]);
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  assert.equal(await picker.getByRole("checkbox", { checked: true }).count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(effects(commands).length, baseline);
  fixture.finish(" finished without dispatching the paused queue");
  await page.locator(".answer-actions").waitFor();
  assert.equal(fixture.exchanges.length, 1);

  await prompt.focus(); await prompt.evaluate(node => node.setSelectionRange(2, 9, "backward"));
  await edit(0);
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  assert.ok(await picker.getByRole("checkbox", { checked: true }).count() > 0, "Cancel retained the original queued plugin choice");
  await page.keyboard.press("Escape");
  await prompt.fill(""); assert.ok(await page.locator("#queue").isDisabled());
  await page.setViewportSize({ width: 580, height: 740 });
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../queue-cancel-narrow.png"), scale: "css" });
  await cancel.focus(); await page.keyboard.down("Enter"); await cancel.waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  await restored();
  assert.deepEqual(await order(), ["original.txt · Original", "Later"]);
  assert.ok(await list.getByRole("button", { name: "Resume", exact: true }).isVisible());
  assert.equal(effects(commands).length, baseline); assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
