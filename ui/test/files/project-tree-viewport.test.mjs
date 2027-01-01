import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { savedState, session } from "../desktop.mjs";

const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test("bounded tree keeps logical keyboard order, sticky hierarchy, notices and exact reads across unmounting", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const { profile, launch, fixture } = await session(t), project = join(profile, "Large tree");
  for (const directory of ["alpha", "omega", "retry"]) await mkdir(join(project, directory), { recursive: true });
  for (const directory of ["alpha", "omega"]) {
    for (let batch = 0; batch < 1000; batch += 100) {
      await Promise.all(Array.from({ length: 100 }, (_, i) => writeFile(
        join(project, directory, `file-${String(batch + i).padStart(4, "0")}.txt`), `${directory} preview`,
      )));
    }
  }
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [{ id: "large", name: "Large tree", path: toNamespacedPath(project) }], selected: 0,
    items: [{ text: "Keep this tree draft", project: "large", model: "" }],
  })));
  const desktop = await launch(), { page } = desktop, commands = [];
  let retryReads = 0;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "listFolder" && command.path === "/project/retry" && ++retryReads === 1) {
        client.send(JSON.stringify({ kind: "folder", id: command.id, entries: null,
          error: "Directory unavailable. " + "A long directory error remains readable at narrow widths. ".repeat(7) }));
      } else server.send(frame);
    });
  });
  await page.reload(); await page.setViewportSize({ width: 1121, height: 800 });
  await page.waitForFunction(() => document.querySelector("#prompt")?.value === "Keep this tree draft");
  await page.locator("#toggle-panel").click();
  const tree = page.locator(".project-tree"), scroll = tree.locator(".tree-viewport");
  const row = path => tree.locator(`[data-path="${path}"]`);
  const activePath = () => page.evaluate(() => document.activeElement?.dataset.path);
  const focusedVisible = async () => {
    await settle(page);
    assert.equal(await scroll.evaluate(node => {
      const focused = document.activeElement?.getBoundingClientRect(), bounds = node.getBoundingClientRect();
      return !!focused && focused.top >= bounds.top - 1 && focused.bottom <= bounds.bottom + 1;
    }), true, "keyboard focus is inside the final viewport after reconciliation");
  };
  const lists = () => commands.filter(command => command.kind === "listFolder").map(command => command.path);
  const reads = () => commands.filter(command => command.kind === "previewFile").map(command => command.path);
  await row("/project/alpha").click();
  await row("/project/alpha/file-0000.txt").waitFor(); await settle(page);
  assert.ok(await tree.getByRole("treeitem").count() < 180);
  await page.keyboard.press("End"); assert.equal(await activePath(), "/project/retry"); await focusedVisible();
  await page.keyboard.press("ArrowUp"); assert.equal(await activePath(), "/project/omega");
  await page.keyboard.press("ArrowRight"); await row("/project/omega/file-0000.txt").waitFor();
  await page.keyboard.press("End"); await focusedVisible(); await page.keyboard.press("ArrowRight");
  try { await tree.getByRole("alert").waitFor(); }
  catch (error) {
    console.log("tree error diagnostic", JSON.stringify({ commands: commands.filter(command => command.kind === "listFolder"),
      state: await scroll.evaluate(node => ({ scroll: node.scrollTop, height: node.scrollHeight,
        active: document.activeElement?.outerHTML, content: node.innerText.slice(-1200),
        notices: [...node.querySelectorAll(".tree-notice")].map(notice => notice.outerHTML) })) }));
    throw error;
  }
  await settle(page);
  assert.ok(await tree.getByRole("treeitem").count() < 180);
  await tree.getByRole("alert").scrollIntoViewIfNeeded();
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 800 }); await settle(page);
    await tree.getByRole("alert").scrollIntoViewIfNeeded(); await settle(page);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme); await settle(page);
      const geometry = await tree.getByRole("alert").evaluate(node => ({ height: node.getBoundingClientRect().height,
        width: document.documentElement.scrollWidth, viewport: innerWidth }));
      assert.ok(geometry.height > 28); assert.equal(geometry.width, geometry.viewport);
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({
        path: join(process.env.ASSISTANT_SCREENSHOT, `tree-viewport-${theme}-${width}.png`), scale: "css",
      });
    }
  }
  await page.setViewportSize({ width: 1121, height: 800 });
  await row("/project/retry").press("ArrowLeft"); await page.keyboard.press("ArrowRight");
  await tree.getByText("No files in this folder", { exact: true }).waitFor();
  await page.keyboard.press("End"); await page.keyboard.press("ArrowUp");
  assert.equal(await activePath(), "/project/omega/file-0999.txt");
  assert.deepEqual(await row("/project/omega/file-0999.txt").evaluate(node => ({
    level: node.ariaLevel, position: node.ariaPosInSet, size: node.ariaSetSize,
    parent: node.parentElement.role, folder: node.parentElement.previousElementSibling.dataset.path,
  })), { level: "2", position: "1000", size: "1000", parent: "group", folder: "/project/omega" });
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowUp");
  assert.equal(await activePath(), "/project/alpha/file-0999.txt"); assert.deepEqual(reads(), []);
  await page.keyboard.press("Enter"); await page.locator("#file-source").getByText("alpha preview", { exact: true }).waitFor();
  assert.deepEqual(reads(), ["/project/alpha/file-0999.txt"]);
  const filter = page.getByRole("textbox", { name: "Filter files", exact: true });
  await filter.fill("alpha/file-0999"); await tree.getByRole("treeitem", { name: "alpha/file-0999.txt", exact: true }).waitFor();
  await filter.press("Escape");
  assert.equal(await row("/project/alpha/file-0999.txt").getAttribute("aria-selected"), "true");
  assert.equal(await filter.evaluate(node => node === document.activeElement), true);
  await row("/project/alpha/file-0999.txt").focus(); await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft"); assert.equal(await activePath(), "/project/alpha");
  assert.equal(await row("/project/alpha/file-0999.txt").count(), 0, "collapsed descendants release their DOM");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("End"); await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowUp");
  assert.equal(await activePath(), "/project/alpha/file-0999.txt");
  assert.equal(await row("/project/alpha/file-0999.txt").getAttribute("aria-selected"), "true");
  await scroll.evaluate(node => { node.scrollTop = 300; }); await settle(page);
  const sticky = await row("/project/alpha").boundingBox(), bounds = await scroll.boundingBox();
  assert.ok(Math.abs(sticky.y - bounds.y) < 2, "real ancestor remains sticky above omitted rows");
  assert.ok(await tree.getByRole("treeitem").count() < 180);
  assert.equal(await tree.locator('[tabindex="0"]:not([hidden] *)').count(), 1);
  assert.deepEqual(lists(), ["/project", "/project/alpha", "/project/omega", "/project/retry", "/project/retry"]);
  assert.deepEqual(reads(), ["/project/alpha/file-0999.txt"]);
  assert.equal(commands.filter(command => command.kind === "findFiles").length, 1);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep this tree draft");
  assert.equal(fixture.exchanges.length, 0);
  assert.equal(commands.some(command => ["ask", "askQueued", "decide", "steer", "stop"].includes(command.kind)), false);
  await desktop.close(true);
});
