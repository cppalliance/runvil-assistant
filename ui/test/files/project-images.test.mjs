import assert from "node:assert/strict";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("project PNG and JPEG previews fit locally and recover without changing drafts", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Design notes");
  await mkdir(root);
  await mkdir(join(profile, "state"));
  const draft = "Review these designs later";
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: draft, project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Design notes", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const images = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 1000;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ebeff5";
    ctx.fillRect(0, 0, 1600, 1000);
    ctx.fillStyle = "#182b48";
    ctx.font = "bold 60px sans-serif";
    ctx.fillText("Project overview", 100, 150);
    ctx.font = "32px sans-serif";
    ctx.fillText("A local image preview", 100, 210);
    for (const [x, label, color] of [[100, "Explore", "#7db3df"], [600, "Build", "#8bcbb5"], [1100, "Review", "#c2ace0"]]) {
      ctx.fillStyle = color;
      ctx.fillRect(x, 330, 400, 420);
      ctx.fillStyle = "#182b48";
      ctx.font = "bold 42px sans-serif";
      ctx.fillText(label, x + 40, 430);
    }
    const png = canvas.toDataURL("image/png").split(",")[1];
    canvas.width = 600;
    canvas.height = 1200;
    ctx.fillStyle = "#9bc4dd";
    ctx.fillRect(0, 0, 600, 1200);
    ctx.fillStyle = "#284762";
    ctx.font = "40px sans-serif";
    ctx.fillText("Portrait JPEG", 50, 130);
    return { png, jpeg: canvas.toDataURL("image/jpeg").split(",")[1] };
  });
  const png = Buffer.from(images.png, "base64");
  for (const name of ["overview.png", "disguised.txt", "removed.png"]) await writeFile(join(root, name), png);
  await writeFile(join(root, "portrait.jpg"), Buffer.from(images.jpeg, "base64"));
  await writeFile(join(root, "broken.png"), Buffer.concat([png.subarray(0, 8), Buffer.from("not an image")]));
  const oversized = Buffer.alloc(4 * 1024 * 1024 + 1);
  png.subarray(0, 8).copy(oversized);
  await writeFile(join(root, "oversized.png"), oversized);
  await writeFile(join(root, "source.png"), "This is text despite its extension.");
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame).kind); server.send(frame); });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#project-name").getByText("Design notes").waitFor();
  const prompt = page.locator("#prompt");
  const panel = page.locator("#file-viewer");
  const files = page.getByRole("button", { name: "Files", exact: true });
  const item = name => panel.getByRole("treeitem", { name, exact: true });
  const image = panel.locator("#project-image img");
  const fitted = async (width, height) => {
    await image.waitFor();
    assert.deepEqual(await image.evaluate(img => [img.naturalWidth, img.naturalHeight]), [width, height]);
    assert.ok(await image.evaluate(img => {
      const box = img.getBoundingClientRect();
      const panel = img.parentElement.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.width <= panel.width && box.height <= panel.height
        && box.left >= panel.left && box.right <= panel.right && box.bottom <= panel.bottom;
    }), "The decoded image fits inside the panel");
  };
  await files.click();
  await item("overview.png").click();
  await fitted(1600, 1000);
  assert.equal(await image.getAttribute("alt"), "overview.png");
  assert.equal(await panel.locator("#file-title").innerText(), "overview.png");
  for (const selector of ["#file-options", "#file-source", "#file-preview"]) assert.ok(await panel.locator(selector).isHidden());
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-image.png"), scale: "css" });
  }
  await panel.getByRole("button", { name: "Reveal open file in tree", exact: true }).click();
  await item("overview.png").waitFor();
  assert.ok(await item("overview.png").evaluate(node => node === document.activeElement));
  await item("portrait.jpg").click();
  await fitted(600, 1200);
  await page.setViewportSize({ width: 390, height: 758 });
  await fitted(600, 1200);
  await panel.locator("#project-image").press("Escape");
  await fitted(1600, 1000);
  assert.equal(await image.getAttribute("alt"), "overview.png");
  await panel.locator("#project-image").press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert.ok(await files.evaluate(node => node === document.activeElement));
  await page.setViewportSize({ width: 1121, height: 758 });
  await files.click();
  await item("disguised.txt").click();
  await fitted(1600, 1000);
  assert.ok(await panel.locator("#project-files").isVisible());
  await item("source.png").click();
  await panel.locator("#file-source").getByText("This is text despite its extension.", { exact: true }).waitFor();
  assert.ok(await panel.locator("#project-image").isHidden());
  assert.ok(await panel.locator("#project-files").isVisible());
  await unlink(join(root, "removed.png"));
  for (const [name, error] of [
    ["broken.png", "This image could not be decoded. Try another PNG or JPEG file."],
    ["oversized.png", "Only images up to 4 MiB can be previewed."],
    ["removed.png", "The requested project path is unavailable. Check the path and try again."],
  ]) {
    await item(name).click();
    await panel.getByText(error, { exact: true }).waitFor();
    assert.ok(await panel.locator("#project-image").isHidden());
    assert.equal(await image.count(), 0);
    assert.ok(await panel.locator("#project-files").isVisible());
  }
  assert.equal(await prompt.inputValue(), draft);

  // Keep a valid decode pending while the user navigates to another chat.
  await page.evaluate(() => {
    const decode = Image.prototype.decode;
    Image.prototype.decode = async function () {
      await decode.call(this);
      await new Promise(resolve => { window.finishPreviewDecode = resolve; });
    };
  });
  await item("overview.png").click();
  await page.waitForFunction(() => typeof window.finishPreviewDecode === "function");
  await page.locator("#create").click();
  await panel.waitFor({ state: "hidden" });
  await prompt.fill("Another unsent draft");
  await page.evaluate(() => window.finishPreviewDecode());
  assert.equal(await image.count(), 0);
  await files.click();
  await panel.getByRole("button", { name: "Open project", exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), "Another unsent draft");
  await files.click();
  await page.locator("nav .chat").filter({ hasText: draft }).click();
  assert.equal(await prompt.inputValue(), draft);
  assert.equal(commands.includes("ask"), false);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});

