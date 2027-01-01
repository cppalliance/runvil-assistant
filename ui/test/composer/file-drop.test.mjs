import assert from "node:assert/strict";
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
