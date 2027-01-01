import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("send images without text, retry unchanged, queue an image and restore its admitted turn", {
  skip: process.platform !== "win32", timeout: 55000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => {
    const command = JSON.parse(String(payload));
    if (["ask", "askQueued", "steer"].includes(command.kind)) commands.push(command);
  }));
  await page.reload();
  await chooseModel(page);
  const editor = page.getByRole("textbox", { name: "Message" });
  const source = page.locator("#source");
  const selected = page.locator("#selected");
  const send = page.getByRole("button", { name: "Send", exact: true });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const queue = page.getByRole("region", { name: "Queued messages" });
  const live = () => page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const png = await page.screenshot({ scale: "css", clip: { x: 0, y: 0, width: 120, height: 90 } });
  const jpeg = await page.screenshot({ scale: "css", type: "jpeg", clip: { x: 0, y: 0, width: 160, height: 100 } });
  const files = [
    { name: "screen.png", mimeType: "image/png", buffer: png },
    { name: "photo.jpg", mimeType: "image/jpeg", buffer: jpeg },
  ];
  const urls = files.map(file => `data:${file.mimeType};base64,${file.buffer.toString("base64")}`);
  await source.setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Text still requires a prompt") });
  await selected.getByText("note.txt", { exact: true }).waitFor();
  assert.ok(await send.isDisabled());
  await selected.getByRole("button", { name: "Remove attachment" }).click();
  await source.setInputFiles(files);
  await selected.getByRole("button", { name: "photo.jpg", exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector("#send").disabled);
  assert.equal(await editor.inputValue(), "");

  fixture.fail(403, "private credential");
  await send.click();
  await page.getByText(/provider denied access.*credentials/).waitFor();
  await selected.getByRole("button", { name: "photo.jpg", exact: true }).waitFor();
  assert.equal(await editor.inputValue(), "");
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(commands[0].prompt, "");
  assert.deepEqual(commands[0].files.map(file => file.data), urls);
  const images = exchange => {
    const message = exchange.messages.findLast(message => message.role === "user");
    assert.ok(message, "The submitted user message retains its image blocks");
    return message.blocks.filter(block => block.type === "image").map(block => block.url);
  };
  assert.deepEqual(images(fixture.exchanges[0]), urls);

  await send.click();
  await live();
  assert.equal(fixture.exchanges.length, 2);
  assert.deepEqual(images(fixture.exchanges[1]), urls);
  assert.equal(commands[1].prompt, "");
  assert.deepEqual(commands[1].files, commands[0].files);
  assert.ok(await page.getByRole("button", { name: "Image message", exact: true }).isVisible());
  assert.equal(await page.getByRole("button", { name: "Copy message", exact: true }).count(), 0);
  assert.ok(await page.getByRole("button", { name: "Search sent prompts", exact: true }).isDisabled());

  await source.setInputFiles([files[1]]);
  await selected.getByRole("button", { name: "photo.jpg", exact: true }).waitFor();
  await editor.press("Control+Enter");
  await queue.getByText("photo.jpg", { exact: true }).waitFor();
  assert.deepEqual(await queue.locator("li > .queued-label").allTextContents(), ["photo.jpg"]);
  assert.ok(await queue.getByRole("button", { name: "Steer", exact: true }).isHidden());
  assert.ok(await queue.getByRole("group", { name: "Preview queued message 1: photo.jpg" }).isVisible());
  await editor.fill("Keep my next draft");
  await queue.getByRole("button", { name: "Queued message actions" }).click();
  await queue.getByRole("menuitem", { name: "Edit message" }).click();
  assert.equal(await editor.inputValue(), "");
  assert.ok(await selected.getByRole("button", { name: "photo.jpg", exact: true }).isVisible());
  await editor.press("Control+Enter");
  assert.equal(await editor.inputValue(), "Keep my next draft");
  fixture.finish(" first");
  await page.locator(".question").nth(2).waitFor();
  await live();
  assert.equal(fixture.exchanges.length, 3);
  assert.deepEqual(images(fixture.exchanges[2]), [urls[1]]);
  assert.equal(commands[2].kind, "askQueued");
  assert.equal(commands[2].input.prompt, "");
  assert.equal(commands[2].remaining.text, "Keep my next draft");
  assert.deepEqual(commands[2].remaining.queue, []);
  assert.equal(await editor.inputValue(), "Keep my next draft");
  assert.ok(await queue.isHidden());

  await page.reload();
  await live();
  assert.equal(fixture.exchanges.length, 3, "Reload must replay the admitted images without another provider turn");
  assert.equal(commands.length, 3);
  assert.equal(await editor.inputValue(), "Keep my next draft");
  assert.equal(await page.locator(".question").last().getByRole("button", { name: "image.jpeg", exact: true }).count(), 1);
  assert.ok(await page.getByRole("button", { name: "Image message", exact: true }).isVisible());
  assert.ok(await page.getByRole("button", { name: "Search sent prompts", exact: true }).isDisabled());
  await stop.click();
  await stop.waitFor({ state: "hidden" });
  assert.equal(fixture.exchanges.length, 3);
  await editor.fill("");
  await source.setInputFiles([files[0]]);
  await selected.getByRole("button", { name: "screen.png", exact: true }).waitFor();
  await selected.getByRole("button", { name: "Remove screen.png", exact: true }).click();
  assert.ok(await send.isDisabled());
  await desktop.close(true);
});
