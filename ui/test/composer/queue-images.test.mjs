import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 75000 };
const draft = prompt => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);

async function prepare(t, count = 2) {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => {
    const command = JSON.parse(String(payload));
    if (["ask", "askQueued", "steer", "stop", "decide"].includes(command.kind)) commands.push(command);
  }));
  await page.reload(); await chooseModel(page);
  const prompt = page.locator("#prompt"), source = page.locator("#source"), selected = page.locator("#selected");
  const queue = page.locator("#follow-ups"), gallery = page.getByRole("dialog", { name: "Image preview", exact: true });
  const png = await page.screenshot({ scale: "css", clip: { x: 0, y: 0, width: 120, height: 90 } });
  const jpeg = await page.screenshot({ scale: "css", type: "jpeg", clip: { x: 0, y: 0, width: 160, height: 100 } });
  const file = (name, jpg = false) => ({ name, mimeType: jpg ? "image/jpeg" : "image/png", buffer: jpg ? jpeg : png });
  const attach = async files => {
    await source.setInputFiles(files);
    await page.waitForFunction(() => !document.querySelector("#selected").textContent.includes("Reading files…"));
    await selected.getByRole("button", { name: files.at(-1).name, exact: true }).waitFor();
  };
  await prompt.fill("Image preview owner");
  await attach([file("sent.png")]); await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const images = Array.from({ length: count }, (_, index) => file(`queued-${index + 1}.${index % 2 ? "jpg" : "png"}`, index % 2 === 1));
  await attach(images);
  await prompt.fill("Compare queued screenshots"); await prompt.press("Control+Enter");
  await attach([file("other-row.png")]);
  await prompt.fill("Another queued image"); await prompt.press("Control+Enter");
  await attach([file("draft.png")]);
  await source.setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("Independent draft attachment") });
  await selected.getByText("draft.txt", { exact: true }).waitFor();
  await prompt.fill("Keep the independent draft"); await prompt.press("End"); await prompt.press("X");
  await prompt.evaluate(node => node.setSelectionRange(2, 11, "backward"));
  return { desktop, fixture, page, prompt, selected, queue, gallery, commands, images };
}

test("queued thumbnails share the image viewer without changing the current draft or another row", options, async t => {
  const { desktop, fixture, page, prompt, selected, queue, gallery, commands, images } = await prepare(t);
  const before = await draft(prompt);
  const first = queue.locator(".queued-message").first();
  const thumbnails = first.locator(".open-image");
  const urls = images.map(file => `data:${file.mimeType};base64,${file.buffer.toString("base64")}`);
  assert.deepEqual(await first.locator("img").evaluateAll(nodes => nodes.map(node => node.src)), urls);
  assert.equal(await queue.getByRole("group", { name: "Images in queued message 1", exact: true }).count(), 1);
  await thumbnails.first().focus(); await page.keyboard.press("Enter");
  await gallery.getByRole("img", { name: images[0].name, exact: true }).waitFor();
  assert.ok(await gallery.getByRole("button", { name: "Previous image" }).isHidden());
  await page.keyboard.press("ArrowRight");
  await gallery.getByRole("img", { name: images[1].name, exact: true }).waitFor();
  assert.ok(await gallery.getByRole("button", { name: "Next image" }).isHidden());
  await page.keyboard.press("ArrowRight");
  assert.equal(await gallery.locator("img").getAttribute("src"), urls[1]);
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction(() => document.querySelector("#image-preview img").naturalWidth > 0);
  await gallery.getByRole("button", { name: "Zoom", exact: true }).click();
  await gallery.getByRole("menuitem", { name: "200%", exact: true }).click();
  assert.equal(await gallery.locator("#image-zoom span").textContent(), "200%");
  await page.evaluate(() => {
    window.imageCopies = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async write([item]) {
        const blob = await item.getType("image/png"), reader = new FileReader();
        await new Promise(resolve => { reader.onload = resolve; reader.readAsDataURL(blob); });
        window.imageCopies.push(reader.result);
      },
    } });
  });
  await gallery.locator("img").click({ button: "right" });
  const copy = page.getByRole("menuitem", { name: "Copy image", exact: true });
  await copy.waitFor();
  assert.ok(await page.getByRole("menuitem", { name: "Move image earlier", exact: true }).isHidden());
  assert.ok(await page.getByRole("menuitem", { name: "Move image later", exact: true }).isHidden());
  await copy.click(); await page.waitForFunction(() => window.imageCopies.length === 1);
  assert.deepEqual(await page.evaluate(() => window.imageCopies), [urls[0]]);
  await page.keyboard.press("Escape"); await gallery.waitFor({ state: "hidden" });
  assert.ok(await thumbnails.first().evaluate(node => node === document.activeElement));
  assert.deepEqual(await draft(prompt), before);
  assert.ok(await selected.getByRole("button", { name: "draft.png", exact: true }).isVisible());
  assert.ok(await selected.getByText("draft.txt", { exact: true }).isVisible());
  await thumbnails.first().press("Shift+F10"); await copy.waitFor();
  assert.ok(await page.getByRole("menuitem", { name: "Move image later", exact: true }).isHidden());
  await page.keyboard.press("Escape");
  await first.getByRole("button", { name: "Queued message actions", exact: true }).click();
  await first.getByRole("menuitem", { name: "Move down", exact: true }).click();
  const moved = queue.locator(".queued-message").last();
  assert.ok(await moved.getByRole("button", { name: "Queued message actions", exact: true }).evaluate(node => node === document.activeElement));
  assert.deepEqual(await moved.locator("img").evaluateAll(nodes => nodes.map(node => node.src)), urls);
  await prompt.focus(); await prompt.press("Control+z");
  assert.equal(await prompt.inputValue(), "Keep the independent draft");
  assert.equal(fixture.exchanges.length, 1);
  assert.deepEqual(commands.map(command => command.kind), ["ask"]);
  await desktop.close(true);
});

test("queued preview ownership retires replaced rows and never closes draft or sent-image previews", options, async t => {
  const { desktop, page, prompt, selected, queue, gallery, commands } = await prepare(t, 8);
  const before = await draft(prompt);
  const open = async () => {
    await queue.locator(".open-image").first().click();
    await gallery.waitFor();
  };
  const retired = async () => {
    await gallery.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.querySelector("#image-preview img").hasAttribute("src"));
  };
  await page.setViewportSize({ width: 390, height: 758 });
  const strip = queue.locator(".queued-images").first();
  assert.equal(await strip.locator("img").count(), 8);
  for (const theme of ["light", "dark"]) {
    await prompt.press("Control+Comma");
    await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("button", { name: "Appearance", exact: true }).click();
    await page.getByRole("dialog", { name: "Settings", exact: true }).getByRole("combobox", { name: "Appearance" }).selectOption(theme);
    await page.keyboard.press("Escape");
    await strip.locator(".open-image").last().focus();
    const bounds = await strip.evaluate(node => {
      const box = node.getBoundingClientRect(), row = node.closest("li"), image = node.querySelector("img");
      return { left: box.left, right: box.right, viewport: innerWidth, width: image.getBoundingClientRect().width,
        height: image.getBoundingClientRect().height, overflow: row.scrollWidth - row.clientWidth };
    });
    assert.ok(bounds.left >= 0 && bounds.right <= bounds.viewport && bounds.overflow <= 1, JSON.stringify(bounds));
    assert.ok(Math.abs(bounds.width - 24) < 0.01 && Math.abs(bounds.height - 24) < 0.01, JSON.stringify(bounds));
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `queue-images-${theme}.png`), scale: "css" });
  }
  await prompt.evaluate(node => node.setSelectionRange(2, 11, "backward"));
  await open();
  // Exercise source transitions while the modal owns focus. A synchronous
  // delete and Undo restores the message objects but creates fresh row DOM.
  await page.evaluate(() => {
    document.querySelector('#follow-ups .remove').click();
    Array.from(document.querySelectorAll('.toast-actions button')).find(button => button.textContent === "Undo").click();
  });
  await retired(); assert.equal(await queue.locator(".queued-images").first().locator("img").count(), 8);
  assert.deepEqual(await draft(prompt), before);
  await open();
  await queue.locator('[value="edit"]').first().evaluate(node => node.click());
  await retired();
  assert.equal(await selected.locator("img").count(), 8);
  await page.getByRole("button", { name: "Cancel edit", exact: true }).click();
  assert.deepEqual(await draft(prompt), before);
  await open();
  await queue.locator('[value="down"]').first().evaluate(node => node.click());
  await retired();
  await open();
  await page.locator("#create").evaluate(node => node.click());
  await retired();
  await page.locator("#toggle").click();
  await page.getByRole("button", { name: "Image preview owner", exact: true }).click();
  assert.equal(await queue.locator(".queued-images").count(), 2);
  assert.ok(await gallery.isHidden());
  assert.equal(await prompt.inputValue(), before[0]);
  // Chat navigation places the caret at the end. Establish a selection for
  // the remaining preview checks without changing that existing behavior.
  await prompt.evaluate(node => node.setSelectionRange(2, 11, "backward"));
  for (const source of [selected.getByRole("button", { name: "draft.png", exact: true }),
    page.locator(".question").getByRole("button", { name: "sent.png", exact: true })]) {
    await open();
    // Replacing the modal's owner also releases its queue watcher, without
    // relying on a close event between the two preview activations.
    await source.evaluate(node => node.click()); await gallery.waitFor();
    const shown = await gallery.locator("img").getAttribute("alt");
    await queue.locator('[value="down"]').first().evaluate(node => node.click());
    assert.ok(await gallery.isVisible());
    assert.equal(await gallery.locator("img").getAttribute("alt"), shown);
    await page.keyboard.press("Escape"); await gallery.waitFor({ state: "hidden" });
  }
  await open();
  await queue.locator(".remove").first().evaluate(node => node.click());
  await retired();
  assert.deepEqual(await draft(prompt), before);
  assert.ok(await selected.getByText("draft.txt", { exact: true }).isVisible());
  assert.deepEqual(commands.map(command => command.kind), ["ask"]);
  await desktop.close(true);
});
