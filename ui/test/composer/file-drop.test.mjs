import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

// Browser File objects exercise the portable drop path without native dialogs.
async function drag(page, type, { target = "#prompt", kind = "file", related = null, name = "dropped.txt" } = {}) {
  return page.locator(target).evaluate((node, value) => {
    const dataTransfer = new DataTransfer();
    if (value.kind === "text") dataTransfer.setData("text/plain", "ordinary dragged text");
    else if (value.kind === "image") {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 2;
      const bytes = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]), char => char.charCodeAt(0));
      dataTransfer.items.add(new File([bytes], value.name, { type: "image/png" }));
    } else {
      const contents = value.kind === "invalid" ? new Uint8Array([255, 0]) : "Dropped file contents";
      dataTransfer.items.add(new File([contents], value.name, { type: "text/plain" }));
    }
    const event = new DragEvent(value.type, {
      bubbles: true, cancelable: true, dataTransfer,
      relatedTarget: value.related ? document.querySelector(value.related) : null,
    });
    node.dispatchEvent(event);
    // WebView2 keeps synthetic dropEffect at "none"; acceptance is observed
    // through the shared visual state and the eventual attachment chips.
    return event.defaultPrevented;
  }, { type, kind, related, name });
}

test("reading protects retained attachment edits while explicit cancellation and retry preserve the draft", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop, commands = [];
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => commands.push(JSON.parse(String(payload)))));
  await page.reload();
  await page.evaluate(async () => {
    const original = window.fetch;
    window.attachmentSaveCalls = [];
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.attachmentSaveCalls.push(JSON.parse(request.body));
      return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), {
        headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
      }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null });
    if (window.attachmentSaveCalls.length !== 1 || window.attachmentSaveCalls[0].text !== null) throw Error("Save interception failed");
    window.attachmentSaveCalls = [];
  });
  await chooseModel(page);
  const prompt = page.locator("#prompt"), source = page.locator("#source"), selected = page.locator("#selected");
  const files = await page.evaluate(() => ["A", "B", "C"].map((name, index) => {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 2;
    const context = canvas.getContext("2d"); context.fillStyle = ["red", "green", "blue"][index]; context.fillRect(0, 0, 2, 2);
    return { name: name + ".png", data: canvas.toDataURL("image/png") };
  }));
  const upload = file => ({ name: file.name, mimeType: "image/png", buffer: Buffer.from(file.data.split(",")[1], "base64") });
  await prompt.fill("Keep draft while adding screenshots");
  await source.setInputFiles(upload(files[0])); await selected.getByRole("button", { name: "A.png", exact: true }).waitFor();
  await prompt.evaluate(node => {
    const clipboardData = new DataTransfer(); clipboardData.setData("text/plain", "Retained pasted text ".repeat(300));
    node.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await selected.getByRole("button", { name: "Show in text field", exact: true }).waitFor();
  await prompt.evaluate(node => node.setSelectionRange(5, 10, "backward"));
  const draft = () => prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  const before = await draft(), model = await page.locator("#choose").textContent();
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL, decode = Image.prototype.decode;
    window.completedAttachmentDecodes = [];
    window.attachmentReadReleases = [];
    Image.prototype.decode = async function () {
      await decode.call(this); window.completedAttachmentDecodes.push(this.src);
    };
    FileReader.prototype.readAsDataURL = function (file) {
      if (file.name !== "B.png") return read.call(this, file);
      window.attachmentReadReleases.push(() => read.call(this, file));
    };
    window.restoreAttachmentReads = () => { FileReader.prototype.readAsDataURL = read; Image.prototype.decode = decode; };
  });
  const images = () => selected.locator("img").evaluateAll(nodes => nodes.map(image => [image.alt, image.src]));
  const expectedImages = files.map(file => [file.name, file.data]);
  const release = async (index, decodes) => {
    await page.evaluate(index => window.attachmentReadReleases[index](), index);
    await page.waitForFunction(count => window.completedAttachmentDecodes.length === count, decodes);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  };
  await source.setInputFiles(files.slice(1).map(upload));
  const reading = selected.getByText("Reading files…", { exact: true }); await reading.waitFor();
  assert.ok(await page.locator("#send").isDisabled());
  const remove = selected.getByRole("button", { name: "Remove A.png", exact: true });
  const restore = selected.getByRole("button", { name: "Show in text field", exact: true });
  const cancel = selected.getByRole("button", { name: "Cancel reading files", exact: true });
  assert.ok(await remove.isDisabled()); assert.ok(await restore.isDisabled()); assert.ok(await cancel.isEnabled());
  assert.equal(await cancel.getAttribute("title"), "Cancel reading files");
  await remove.evaluate(node => node.onclick()); await restore.evaluate(node => node.onclick());
  assert.ok(await reading.isVisible()); assert.deepEqual(await images(), expectedImages.slice(0, 1));
  assert.deepEqual(await draft(), before);
  await selected.getByRole("button", { name: "A.png", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Image preview", exact: true }); await preview.waitFor();
  await preview.getByRole("button", { name: "Close image preview", exact: true }).click();
  if (process.env.ASSISTANT_ATTACHMENT_CAPTURES) {
    await mkdir(process.env.ASSISTANT_ATTACHMENT_CAPTURES, { recursive: true });
    for (const theme of ["light", "dark"]) {
      await prompt.press("Control+Comma");
      const settings = page.getByRole("dialog", { name: "Settings", exact: true });
      await settings.getByRole("button", { name: "Appearance", exact: true }).click();
      await settings.getByRole("combobox", { name: "Appearance", exact: true }).selectOption(theme);
      await settings.getByRole("button", { name: "Close settings", exact: true }).click();
      for (const width of [1121, 390]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
        assert.ok(await remove.isDisabled()); assert.ok(await cancel.isEnabled());
        await cancel.scrollIntoViewIfNeeded();
        assert.ok(await cancel.evaluate(node => {
          const control = node.getBoundingClientRect(), pane = node.closest("#selected").getBoundingClientRect();
          return control.top >= pane.top && control.bottom <= pane.bottom && control.left >= 0 && control.right <= innerWidth;
        }), "The capture shows the actionable cancellation control inside the attachment scroller");
        await page.screenshot({ path: join(process.env.ASSISTANT_ATTACHMENT_CAPTURES, `attachment-reading-${theme}-${width}.png`), scale: "css" });
      }
    }
    await page.setViewportSize({ width: 1121, height: 800 });
  }
  await release(0, 2);
  await selected.getByRole("button", { name: "C.png", exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.completedAttachmentDecodes), files.slice(1).map(file => file.data));
  assert.deepEqual(await images(), expectedImages); assert.ok(await reading.isHidden());
  assert.ok(await remove.isEnabled()); assert.ok(await restore.isEnabled());
  await remove.click(); await page.getByRole("button", { name: "Undo attachment removal", exact: true }).click();
  assert.deepEqual(await images(), expectedImages); assert.deepEqual(await draft(), before);
  for (const name of ["B.png", "C.png"]) await selected.getByRole("button", { name: "Remove " + name, exact: true }).click();
  await source.setInputFiles(files.slice(1).map(upload)); await reading.waitFor();
  await cancel.evaluate(node => { window.oldAttachmentCancel = node.onclick; });
  await cancel.click(); assert.ok(await reading.isHidden()); assert.deepEqual(await images(), expectedImages.slice(0, 1));
  assert.ok(await remove.isEnabled()); assert.ok(await restore.isEnabled());
  await source.setInputFiles(files.slice(1).map(upload)); await reading.waitFor();
  await page.evaluate(() => window.oldAttachmentCancel());
  assert.ok(await reading.isVisible(), "An old cancellation callback cannot cancel the retry");
  await release(1, 4);
  assert.ok(await reading.isVisible(), "The cancelled batch completion cannot replace the new read");
  assert.deepEqual(await images(), expectedImages.slice(0, 1));
  await release(2, 6); await selected.getByRole("button", { name: "C.png", exact: true }).waitFor();
  assert.deepEqual(await images(), expectedImages); assert.deepEqual(await draft(), before);
  assert.equal(await page.locator("#choose").textContent(), model);
  await page.evaluate(() => window.restoreAttachmentReads());
  assert.equal(fixture.exchanges.length, 0);
  assert.deepEqual(commands.filter(command => ["ask", "askQueued", "decide", "stop", "steer", "resume"].includes(command.kind)), []);
  assert.deepEqual(await page.evaluate(() => window.attachmentSaveCalls), []);
  await desktop.close(true);
});

test("file drag feedback follows attachment availability and clears without changing the draft", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 800 });
  await chooseModel(page);
  const prompt = page.locator("#prompt"), overlay = page.locator("#drop-target");
  const composer = page.locator(".composer"), selected = page.locator("#selected");
  const draft = "Keep this draft while adding a file";
  await prompt.fill(draft);
  const inactive = async () => {
    await overlay.waitFor({ state: "hidden" });
    assert.equal(await composer.getAttribute("data-composer-drag-active"), null);
    assert.equal(await prompt.inputValue(), draft);
    assert.equal(fixture.exchanges.length, 0);
  };
  const active = async () => {
    await overlay.waitFor();
    assert.equal(await composer.getAttribute("data-composer-drag-active"), "");
    assert.equal(await overlay.innerText(), "Drop to attach");
  };

  assert.equal(await drag(page, "dragover", { kind: "text" }), false);
  await inactive();
  assert.equal(await drag(page, "dragenter"), true);
  await active();
  await drag(page, "dragleave", { related: ".composer-body" });
  await active();
  await drag(page, "dragleave");
  await inactive();
  for (const cancel of ["dragend", "escape", "blur", "expiry"]) {
    await drag(page, "dragover");
    await active();
    if (cancel === "dragend") await drag(page, "dragend");
    else if (cancel === "escape") await page.keyboard.press("Escape");
    else if (cancel === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await inactive();
  }
  await drag(page, "dragover");
  assert.equal(await drag(page, "dragover", { target: "#sidebar" }), true);
  await inactive();
  await drag(page, "drop", { target: "#sidebar" });
  assert.equal(await selected.isHidden(), true);

  await prompt.press("Control+Comma");
  await page.getByRole("dialog", { name: "Settings", exact: true }).waitFor();
  assert.equal(await drag(page, "dragover"), true);
  await drag(page, "drop");
  await inactive();
  await page.getByRole("button", { name: "Close settings", exact: true }).click();
  assert.equal(await selected.isHidden(), true);

  for (const theme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    for (const [size, width] of [["desktop", 1121], ["narrow", 390]]) {
      await page.setViewportSize({ width, height: 800 });
      const before = await page.locator(".composer-body").evaluate(node => getComputedStyle(node).backgroundColor);
      await drag(page, "dragover");
      await active();
      const appearance = await page.locator(".composer-body").evaluate(node => ({
        background: getComputedStyle(node).backgroundColor,
        opacity: getComputedStyle(node).opacity,
        promptOpacity: getComputedStyle(document.querySelector("#prompt")).opacity,
      }));
      assert.notEqual(appearance.background, before);
      assert.equal(appearance.opacity, "1");
      assert.equal(appearance.promptOpacity, "1");
      assert.ok(await overlay.evaluate(node => node.getBoundingClientRect().right <= innerWidth));
      if (process.env.ASSISTANT_SCREENSHOT) {
        await page.evaluate(() => {
          window.fileDragReviewTimer = setInterval(() => {
            const dataTransfer = new DataTransfer();
            dataTransfer.items.add(new File(["Preview"], "preview.txt", { type: "text/plain" }));
            document.querySelector("#prompt").dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
          }, 100);
        });
        try {
          await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `file-drop-${size}-${theme}.png`), scale: "css" });
        } finally {
          await page.evaluate(() => clearInterval(window.fileDragReviewTimer));
        }
      }
      await drag(page, "dragend");
      await inactive();
    }
  }

  await page.setViewportSize({ width: 1121, height: 800 });
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== "waiting.txt") return original.call(this);
      return new Promise(resolve => {
        window.finishDropRead = async () => {
          File.prototype.arrayBuffer = original;
          resolve(await original.call(this));
        };
      });
    };
  });
  await drag(page, "dragenter");
  await page.locator("#source").setInputFiles({ name: "waiting.txt", mimeType: "text/plain", buffer: Buffer.from("Reading fixture") });
  await selected.getByText("Reading files…", { exact: true }).waitFor();
  await inactive();
  assert.equal(await drag(page, "dragover"), true);
  await drag(page, "drop", { name: "ignored.txt" });
  await inactive();
  await page.evaluate(() => window.finishDropRead());
  await selected.getByText("waiting.txt", { exact: true }).waitFor();
  assert.equal(await selected.getByText("ignored.txt", { exact: true }).count(), 0);

  await drag(page, "dragenter");
  await drag(page, "drop", { kind: "image", name: "dropped.png" });
  await inactive();
  await selected.getByRole("button", { name: "dropped.png", exact: true }).waitFor();
  await drag(page, "dragenter");
  await drag(page, "drop");
  await inactive();
  await selected.getByText("dropped.txt", { exact: true }).waitFor();
  await drag(page, "dragenter");
  await drag(page, "drop", { kind: "invalid", name: "invalid.bin" });
  await inactive();
  await selected.getByText("Choose a readable UTF-8 text file.", { exact: true }).waitFor();
  assert.equal(await selected.getByText("waiting.txt", { exact: true }).isVisible(), true);
  assert.equal(await selected.getByText("dropped.txt", { exact: true }).isVisible(), true);
  assert.equal(await selected.getByRole("button", { name: "dropped.png", exact: true }).isVisible(), true);
  assert.equal(await selected.getByText("invalid.bin", { exact: true }).count(), 0);
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
