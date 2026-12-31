import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("Files keeps preview left and tree right while both dividers resize without changing consent", {
  skip: process.platform !== "win32", timeout: 65000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const root = join(profile, "Project");
  await mkdir(root);
  await mkdir(join(profile, "state"));
  await writeFile(join(root, "alpha.txt"), "Alpha preview");
  await writeFile(join(root, "beta.txt"), "Beta preview");
  await writeFile(join(root, "late.txt"), "Stale preview must stay hidden");
  await writeFile(join(root, "binary.bin"), Buffer.from([0, 255]));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep this draft", project: "demo", model: "openrouter/vendor/fixture" }], selected: 0,
    projects: [{ id: "demo", name: "Project", path: toNamespacedPath(root) }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const held = Promise.withResolvers();
  const commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    let delayed;
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      commands.push(command);
      if (command.kind === "previewFile" && command.path === "/project/late.txt") delayed = command.id;
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "filePreview" && event.id === delayed) held.resolve(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload();
  await page.setViewportSize({ width: 1600, height: 900 });
  const prompt = page.locator("#prompt");
  const panel = page.locator("#file-viewer");
  const preview = panel.locator("#file-preview-pane");
  const tree = panel.locator("#project-files");
  const source = panel.locator("#file-source");
  const files = page.getByRole("button", { name: "Files", exact: true });
  const outer = page.getByRole("separator", { name: "Resize Files panel", exact: true });
  const inner = page.getByRole("separator", { name: "Resize file tree", exact: true });
  const item = name => tree.getByRole("treeitem", { name, exact: true });
  const width = locator => locator.evaluate(node => node.getBoundingClientRect().width);
  const panes = async () => {
    assert.ok(await tree.isVisible());
    const [left, right] = await Promise.all([preview.boundingBox(), tree.boundingBox()]);
    assert.ok(left.width > 0 && right.width > 0);
    assert.ok(left.x + left.width <= right.x + 1, "Preview is left of the simultaneously visible tree");
    assert.ok(await panel.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.left >= -1 && box.right <= innerWidth + 1;
    }));
  };
  const drag = async (separator, dx) => {
    const box = await separator.boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 8 });
    await page.mouse.up();
  };
  const bounds = async separator => {
    const value = Number(await separator.getAttribute("aria-valuenow"));
    const min = Number(await separator.getAttribute("aria-valuemin"));
    const max = Number(await separator.getAttribute("aria-valuemax"));
    assert.ok(min > 0 && max >= min && value >= min - 1 && value <= max + 1);
    return { value, min, max };
  };
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this draft");
  await files.click();
  await item("alpha.txt").click();
  await source.getByText("Alpha preview", { exact: true }).waitFor();
  await panes();
  assert.equal(await panel.getByRole("button", { name: "Back to Files" }).count(), 0);
  const initial = await width(panel);
  await drag(outer, -100);
  assert.ok(await width(panel) > initial + 60, "Dragging the outer divider left widens Files");
  const treeWidth = await width(tree);
  await drag(inner, -50);
  assert.ok(await width(tree) > treeWidth + 25, "Dragging the inner divider left widens the tree");
  for (const separator of [outer, inner]) {
    await separator.focus();
    await separator.press("Home");
    let current = await bounds(separator);
    assert.ok(Math.abs(current.value - current.min) <= 1);
    await separator.press("End");
    current = await bounds(separator);
    assert.ok(Math.abs(current.value - current.max) <= 1);
    await separator.press("ArrowRight");
    assert.ok((await bounds(separator)).value < current.value, "Right shrinks a pane to the divider's right");
    await separator.press("ArrowLeft");
    assert.ok(Math.abs((await bounds(separator)).value - current.value) <= 1);
  }
  const retained = [await width(panel), await width(tree)];
  await files.click();
  await panel.waitFor({ state: "hidden" });
  await files.click();
  assert.deepEqual([await width(panel), await width(tree)], retained);
  assert.equal(await source.textContent(), "Alpha preview");
  await page.setViewportSize({ width: 1050, height: 760 });
  await panes();
  await bounds(outer);
  await bounds(inner);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.waitForFunction(() => document.querySelector("main").inert);
  await panes();
  assert.ok(await outer.isHidden());
  await bounds(inner);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForFunction(() => !document.querySelector("main").inert);

  await item("binary.bin").click();
  await panel.getByText("Only UTF-8 text, PNG, and JPEG files can be previewed.").waitFor();
  await panes();
  await item("late.txt").click();
  const release = await held.promise;
  await item("beta.txt").click();
  await source.getByText("Beta preview", { exact: true }).waitFor();
  release();
  await panel.getByRole("button", { name: "Reveal open file in tree" }).click();
  assert.ok(await item("beta.txt").evaluate(node => node === document.activeElement));
  assert.equal(await source.textContent(), "Beta preview");
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.equal(fixture.exchanges.length, 0);

  fixture.requestCommands({ path: "/project/alpha.txt" });
  await prompt.press("Enter");
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.getByRole("button", { name: "Deny" }).waitFor();
  await prompt.fill("Unsent follow-up");
  const decisions = commands.filter(command => command.kind === "decide").length;
  const stops = commands.filter(command => command.kind === "stop").length;
  await prompt.focus();
  await prompt.evaluate(node => node.setSelectionRange(2, 8));
  const beforeCancel = await width(panel);
  const divider = await outer.boundingBox();
  await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
  await page.mouse.down();
  await page.mouse.move(divider.x + 45, divider.y + divider.height / 2, { steps: 5 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await width(panel), beforeCancel);
  assert.ok(await panel.isVisible());
  assert.deepEqual(await prompt.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, 2, 8]);
  assert.equal(commands.filter(command => command.kind === "stop").length, stops);
  await item("alpha.txt").click();
  await source.getByText("Alpha preview", { exact: true }).waitFor();
  await drag(outer, 40);
  await inner.press("ArrowRight");
  await panes();
  assert.equal(commands.filter(command => command.kind === "decide").length, decisions);
  assert.equal(fixture.exchanges.length, 1);
  assert.equal(await prompt.inputValue(), "Unsent follow-up");
  await approval.getByRole("button", { name: "Deny" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" after denial");
  await page.locator(".answer-actions").waitFor();
  assert.equal(commands.filter(command => command.kind === "decide").length, decisions + 1);
  assert.equal(await prompt.inputValue(), "Unsent follow-up");
  await desktop.close(true);
});
