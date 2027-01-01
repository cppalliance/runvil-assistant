import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { savedState, session } from "../desktop.mjs";

test("tree icons, sticky ancestry and loading recovery preserve exact project navigation", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { profile, launch, fixture } = await session(t);
  const a = join(profile, "A"), b = join(profile, "B");
  await mkdir(join(a, "docs", "nested"), { recursive: true });
  await mkdir(join(a, "late")); await mkdir(b);
  const names = ["main.ts", "settings.json", "README.md", "image.png", "bundle.zip", "plain.txt"];
  await Promise.all(names.map(name => writeFile(join(a, name), "fixture")));
  await Promise.all(Array.from({ length: 35 }, (_, i) => writeFile(join(a, `tail-${String(i).padStart(2, "0")}.txt`), "fixture")));
  await Promise.all(Array.from({ length: 40 }, (_, i) => writeFile(join(a, "docs", "nested", `file-${String(i).padStart(2, "0")}.txt`), "fixture")));
  await writeFile(join(a, "late", "old-project.txt"), "old"); await writeFile(join(b, "new-project.txt"), "new");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep draft", project: "a", model: "" }], selected: 0,
    projects: [{ id: "a", name: "A", path: toNamespacedPath(a) }, { id: "b", name: "B", path: toNamespacedPath(b) }],
  })));
  const desktop = await launch(), { page } = desktop;
  const requests = [], rootHeld = Promise.withResolvers(), lateHeld = Promise.withResolvers();
  let rootReads = 0, docsReads = 0, lateId;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "listFolder") {
        requests.push(command);
        if (command.project === "a" && command.path === "/project") {
          rootReads++;
          if (rootReads === 1) { client.send(JSON.stringify({ kind: "folder", id: command.id, entries: null, error: "Root unavailable" })); return; }
          if (rootReads === 2) { rootHeld.resolve(() => server.send(frame)); return; }
        }
        if (command.path === "/project/docs" && ++docsReads === 1) { client.send(JSON.stringify({ kind: "folder", id: command.id, entries: null, error: "Folder unavailable" })); return; }
        if (command.path === "/project/late") lateId = command.id;
      }
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "folder" && event.id === lateId) lateHeld.resolve(() => client.send(frame));
      else client.send(frame);
    });
  });
  await page.reload(); await page.setViewportSize({ width: 1121, height: 758 });
  await page.locator("#project-name").getByText("A", { exact: true }).waitFor();
  await page.locator("#toggle-panel").click();
  const tree = page.locator(".project-tree"), item = name => tree.getByRole("treeitem", { name, exact: true });
  const retry = tree.getByRole("button", { name: "Retry loading files", exact: true });
  await retry.waitFor();
  const oldRetry = await retry.evaluateHandle(node => node.onclick);
  await retry.click();
  const releaseRoot = await rootHeld.promise;
  await tree.getByRole("status").getByText("Loading directory entries…", { exact: true }).waitFor();
  assert.equal(await retry.count(), 0);
  assert.equal(await tree.locator(".tree-loading").evaluate(node => getComputedStyle(node, "::before").width), "20px");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await tree.locator(".tree-loading").evaluate(node => getComputedStyle(node, "::before").animationName), "none");
  releaseRoot(); await item("docs").waitFor();
  for (const [i, kind] of ["code", "config", "markdown", "image", "archive"].entries()) {
    assert.equal(await item(names[i]).locator("svg").getAttribute("data-kind"), kind);
    assert.equal(await item(names[i]).locator("svg").getAttribute("aria-hidden"), "true");
    assert.equal(await item(names[i]).getAttribute("data-path"), `/project/${names[i]}`);
  }
  await item("docs").press("ArrowRight");
  await tree.getByRole("alert").getByText(/Collapse and reopen/).waitFor();
  await item("docs").press("ArrowLeft"); await item("docs").press("ArrowRight");
  await item("nested").waitFor(); await item("docs").press("ArrowRight");
  assert.equal(await item("nested").evaluate(node => node === document.activeElement), true);
  await item("nested").press("ArrowLeft");
  assert.equal(await item("docs").evaluate(node => node === document.activeElement), true);
  await item("nested").press("ArrowRight"); await item("file-00.txt").waitFor();
  const original = await item("nested").elementHandle();
  const filter = page.getByRole("textbox", { name: "Filter files", exact: true });
  await filter.fill("main.ts"); await item("main.ts").waitFor();
  await filter.press("Escape");
  assert.equal(await filter.evaluate(node => node === document.activeElement), true);
  assert.equal(await item("nested").evaluate((node, original) => node === original, original), true);
  assert.equal(await tree.locator('[tabindex="0"]').count(), 1);
  await page.emulateMedia({ reducedMotion: null });
  const scroll = tree.locator(":scope > div").first();
  await scroll.evaluate(node => { node.scrollTop = 300; });
  const sticky = await item("nested").boundingBox(), bounds = await scroll.boundingBox();
  assert.ok(Math.abs(sticky.y - bounds.y) < 2);
  assert.equal(await item("nested").count(), 1);
  await tree.hover();
  assert.equal(await tree.locator('[role="group"]').first().evaluate(node => getComputedStyle(node, "::before").transitionDuration), "0.15s");
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished)));
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `file-tree-${theme}-${width}.png`), scale: "css" });
    }
  }
  await page.setViewportSize({ width: 1121, height: 758 });
  await scroll.evaluate(node => {
    const target = node.querySelector('[data-path="/project/bundle.zip"]');
    node.scrollTop += target.getBoundingClientRect().top - node.getBoundingClientRect().top;
  });
  const branchEnd = await item("nested").boundingBox(), viewport = await scroll.boundingBox();
  assert.ok(branchEnd.y + branchEnd.height <= viewport.y, "Sticky ancestry ends with its own subtree");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished)));
    if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `file-tree-icons-${theme}.png`), scale: "css" });
  }
  await item("late").click(); const releaseLate = await lateHeld.promise;
  await page.getByRole("button", { name: "Start new chat in B", exact: true }).click();
  if (!await tree.isVisible()) await page.locator("#toggle-panel").click();
  await item("new-project.txt").waitFor();
  const count = requests.length;
  await oldRetry.evaluate(run => run()); releaseLate();
  assert.equal(requests.length, count);
  assert.equal(await item("old-project.txt").count(), 0);
  assert.equal(fixture.exchanges.length, 0);
  await oldRetry.dispose(); await desktop.close(true);
});
