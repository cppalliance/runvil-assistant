import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { session, savedState } from "../desktop.mjs";

test("browse project folders and preview only the selected file without sending a turn", {
  skip: process.platform !== "win32", timeout: 48000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const root = join(profile, "Runvil");
  const markdown = "# Architecture\n\nUse **local** previews.\n\n![Example](https://example.invalid/blocked)\n";
  await mkdir(join(root, "docs"), { recursive: true });
  await mkdir(join(root, ".git"));
  await mkdir(join(root, "src"));
  await writeFile(join(root, "docs", "Guide.md"), markdown);
  await writeFile(join(root, "Cargo.toml"), "private source");
  await writeFile(join(root, "data.bin"), Buffer.from([0, 255]));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Preserve the draft", project: "demo", model: "" }], selected: 0,
    projects: [{ id: "demo", name: "Runvil", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const requests = [];
  let capture;
  const held = new Promise(resolve => { capture = resolve; });
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (["listFolder", "previewFile", "cancelFiles"].includes(command.kind)) requests.push(command);
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "filePreview" && event.content?.kind === "text" && event.content.text === "private source") capture(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#project-name").getByText("Runvil").waitFor();
  const prompt = page.locator("#prompt");
  const panel = page.locator("#file-viewer");
  const toggle = page.locator("#toggle-panel");
  const item = name => panel.getByRole("treeitem", { name, exact: true });
  const guide = item("Guide.md");
  const docs = item("docs");
  const rich = panel.locator("#file-preview");
  const source = panel.locator("#file-source");
  assert.equal(requests.length, 0);
  await prompt.press("Control+Alt+b");
  await docs.waitFor();
  assert.equal(await item(".git").count(), 0);
  assert.deepEqual(requests.map(r => r.path), ["/project"]);
  await docs.press("ArrowRight");
  await guide.waitFor();
  await docs.press("ArrowRight");
  assert.ok(await guide.evaluate(node => node === document.activeElement));
  assert.deepEqual(requests.map(r => r.path), ["/project", "/project/docs"]);
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-files.png"), scale: "css" });
  }
  await page.keyboard.press("Enter");
  await rich.getByRole("heading", { name: "Architecture" }).waitFor();
  assert.equal(await rich.locator("img").count(), 0);
  assert.equal(await source.textContent(), markdown);
  assert.equal(requests.at(-1).path, "/project/docs/Guide.md");
  await rich.press("Control+f");
  await page.getByRole("textbox", { name: "Find in file" }).fill("previews");
  await page.keyboard.press("Escape");
  await toggle.click();
  await toggle.click();
  assert.ok(await rich.isVisible());
  await panel.getByRole("button", { name: "Reveal open file in tree" }).click();
  assert.equal(await source.textContent(), markdown);
  assert.ok(await guide.evaluate(node => node === document.activeElement));
  assert.equal(await docs.getAttribute("aria-expanded"), "true");
  assert.equal(requests.length, 3);
  await item("src").click();
  await panel.getByText("No files in this folder").waitFor();
  await item("data.bin").click();
  await panel.getByText("Only UTF-8 text, PNG, and JPEG files can be previewed.").waitFor();
  assert.ok(await panel.locator("#file-options").isHidden());
  assert.ok(await panel.locator("#project-files").isVisible());
  await page.setViewportSize({ width: 390, height: 758 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  await guide.click();
  await rich.waitFor();
  await rich.press("Escape");
  assert.equal(await panel.getByRole("tab", { name: "Guide.md", exact: true }).count(), 0);
  assert.ok(await panel.isVisible());
  await page.keyboard.press("Control+Alt+b");
  await panel.waitFor({ state: "hidden" });
  assert.ok(await toggle.evaluate(node => node === document.activeElement));
  await page.setViewportSize({ width: 1121, height: 758 });
  assert.equal(await prompt.inputValue(), "Preserve the draft");
  await toggle.click();
  await item("Cargo.toml").click();
  const release = await held;
  await page.locator("#create").click();
  await panel.waitFor({ state: "hidden" });
  release();
  await page.locator("#prompt").fill("Another draft");
  assert.ok(await toggle.isVisible());
  assert.ok(requests.some(r => r.kind === "cancelFiles"));
  assert.equal(await source.textContent(), "");
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
