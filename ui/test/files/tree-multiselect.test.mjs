import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { savedState, session } from "../desktop.mjs";

const draft = "Review this please";
const filePath = index => `/project/file-${String(index).padStart(3, "0")}.txt`;
const reference = path => `[${path.slice(path.lastIndexOf("/") + 1)}](${path})`;
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function setup(t) {
  const { profile, fixture, launch } = await session(t), project = join(profile, "Selection");
  await mkdir(join(project, "docs"), { recursive: true }); await mkdir(join(project, "external"));
  await Promise.all(Array.from({ length: 100 }, (_, index) => writeFile(join(project, filePath(index).slice(9)), `Preview ${index}`)));
  await writeFile(join(project, "docs", "note.txt"), "Nested preview");
  await Promise.all(Array.from({ length: 15 }, (_, index) => writeFile(join(project, "external", `remote-${String(index).padStart(2, "0")}.txt`), "Remote preview")));
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ selected: 0,
    items: [draft, "Other draft"].map(text => ({ text, project: "selection", model: "" })),
    projects: [{ id: "selection", name: "Selection", path: toNamespacedPath(project) }],
  })));
  const desktop = await launch(), { page } = desktop, commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => { commands.push(JSON.parse(frame)); server.send(frame); });
  });
  await page.reload(); await page.setViewportSize({ width: 1121, height: 800 });
  await page.waitForFunction(expected => document.querySelector("#prompt")?.value === expected, draft);
  await page.evaluate(async () => {
    const original = window.fetch; window.batchSaves = [];
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      window.batchSaves.push(JSON.parse(request.body));
      return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), {
        headers: { "Content-Type": "application/json", "Tauri-Response": "ok" },
      }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (window.batchSaves.length !== 1) throw Error("Save interception failed");
    window.batchSaves = [];
  });
  await page.evaluate(() => {
    window.batchCopies = [];
    navigator.clipboard.writeText = async text => {
      if (window.copyDenied) throw new Error("Denied");
      if (window.copyHeld) await new Promise(resolve => { window.finishCopy = resolve; });
      window.batchCopies.push(text);
    };
  });
  await page.locator("#toggle-panel").click();
  const tree = page.locator(".project-tree"), bar = tree.locator(".tree-selection");
  const row = path => tree.locator(`[data-path="${path}"]`);
  await row(filePath(0)).waitFor();
  return { desktop, page, fixture, commands, tree, bar, row,
    prompt: page.locator("#prompt"), filter: page.locator("#project-files input"),
    start: () => bar.getByRole("button", { name: "Select files", exact: true }).click(),
    summary: bar.getByRole("status"),
    counts: kind => commands.filter(command => command.kind === kind),
  };
}

test("file selection spans virtual rows, collapsed checks and filtered matches without implicit reads", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const f = await setup(t), { page, tree, bar, row } = f;
  await page.locator("#source").setInputFiles({ name: "retained.txt", mimeType: "text/plain", buffer: Buffer.from("Retained attachment") });
  await page.locator("#selected").getByText("retained.txt", { exact: true }).waitFor();
  await f.start(); await row(filePath(0)).focus(); await page.keyboard.press("Control+a");
  assert.equal(await f.summary.innerText(), "100 files selected");
  assert.ok(await tree.getByRole("treeitem").count() < 60);
  assert.equal(f.counts("previewFile").length, 0);
  await page.keyboard.press("End"); assert.equal(await page.evaluate(() => document.activeElement.dataset.path), filePath(99));
  assert.equal(await row(filePath(99)).getAttribute("aria-selected"), "true");
  await page.keyboard.press("Escape"); await f.start(); await page.keyboard.press("Home");
  const checked = () => tree.locator('[role="treeitem"][aria-selected="true"]').evaluateAll(nodes => nodes.map(node => node.dataset.path));
  await row(filePath(0)).click(); await page.keyboard.press("Shift+ArrowDown"); await page.keyboard.press("Shift+ArrowDown");
  assert.deepEqual(await checked(), [filePath(0), filePath(1), filePath(2)]);
  await page.keyboard.press("Shift+ArrowUp"); assert.deepEqual(await checked(), [filePath(0), filePath(1)]);
  await row(filePath(3)).click({ modifiers: ["Shift"] });
  assert.deepEqual(await checked(), [filePath(0), filePath(1), filePath(2), filePath(3)]);
  await row(filePath(1)).focus(); await page.keyboard.press("Shift+Space");
  assert.deepEqual(await checked(), [filePath(0), filePath(1)]); assert.equal(f.counts("previewFile").length, 0);
  await bar.getByRole("button", { name: "Copy 2 paths", exact: true }).click();
  await page.waitForFunction(() => window.batchCopies.length === 1);
  assert.deepEqual(await page.evaluate(() => window.batchCopies), [[filePath(0), filePath(1)].join("\n")]);
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  await page.evaluate(() => { window.batchCopies = []; });
  await bar.getByRole("button", { name: "Clear selection", exact: true }).click();
  await row(filePath(1)).click(); await row(filePath(0)).click();
  await row("/project/docs").click(); await row("/project/docs/note.txt").click(); await row("/project/docs").click();
  assert.equal(await f.summary.innerText(), "3 files selected · 1 outside this view");
  await f.filter.fill("remote");
  const matches = tree.locator('[role="tree"]:visible');
  await matches.getByRole("treeitem").first().waitFor();
  const remote = await matches.getByRole("treeitem").evaluateAll(nodes => nodes.map(node => node.dataset.path));
  assert.equal(remote.length, 12);
  await f.filter.press("Control+a"); assert.equal(await f.summary.innerText(), "3 files selected · 3 outside this view");
  await f.filter.press("ArrowDown"); await page.keyboard.press("Control+a");
  assert.equal(await f.summary.innerText(), "15 files selected · 3 outside this view");
  const expectedPaths = [filePath(1), filePath(0), "/project/docs/note.txt", ...remote];
  await bar.getByRole("button", { name: "Copy 15 paths", exact: true }).click();
  await page.waitForFunction(() => window.batchCopies.length === 1);
  assert.deepEqual(await page.evaluate(() => window.batchCopies), [expectedPaths.join("\n")]);
  assert.equal(await f.summary.innerText(), "15 files selected · 3 outside this view");
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  assert.equal(await f.prompt.inputValue(), draft);
  await f.prompt.evaluate(node => node.setSelectionRange(7, 11, "backward"));
  await bar.getByRole("button", { name: "Add 15 references to chat", exact: true }).click();
  assert.equal(await f.prompt.inputValue(), "Review " + expectedPaths.map(reference).join(" ") + " please");
  assert.equal(await f.prompt.evaluate(node => document.activeElement === node), true);
  assert.equal(await bar.getByRole("button", { name: "Select files", exact: true }).isVisible(), true);
  await f.prompt.press("Control+z"); assert.equal(await f.prompt.inputValue(), draft);
  assert.equal(await page.locator("#selected").getByText("retained.txt", { exact: true }).isVisible(), true);
  assert.equal(f.counts("previewFile").length, 0); assert.equal(f.counts("ask").length, 0); assert.equal(f.fixture.exchanges.length, 0);
  assert.deepEqual(f.counts("listFolder").map(command => command.path), ["/project", "/project/docs"]);
  assert.deepEqual(f.counts("findFiles").map(command => command.query), ["remote"]);

  // Enter previews only its focused result and leaves the batch intact.
  await f.start(); await matches.getByRole("treeitem").first().click();
  await page.keyboard.press("Enter"); await page.locator("#file-source").getByText("Remote preview", { exact: true }).waitFor();
  assert.equal(await f.summary.innerText(), "1 file selected");
  assert.deepEqual(f.counts("previewFile").map(command => command.path), [remote[0]]);
  assert.equal(await f.prompt.inputValue(), draft);
  await f.desktop.close(true);
});

test("batch refusal, stale offers and clipboard denial retain the draft and checks; narrow Add has one native Undo", {
  skip: process.platform !== "win32", timeout: 90000,
}, async t => {
  const f = await setup(t), { page, bar, row } = f;
  await f.start(); await row(filePath(0)).click(); await row(filePath(1)).click();
  await row(filePath(0)).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "File actions", exact: true });
  const menuAdd = menu.getByRole("menuitem", { name: "Add 2 references to chat", exact: true });
  await menuAdd.evaluate(node => { window.staleBatchAdd = node.onclick; });
  await page.keyboard.press("Escape"); await row(filePath(1)).click(); await row(filePath(1)).click();
  await page.evaluate(() => window.staleBatchAdd()); assert.equal(await f.prompt.inputValue(), draft);
  // Right-clicking an unchecked row replaces checks; a folder never changes them.
  await row(filePath(2)).click({ button: "right" }); await page.keyboard.press("Escape");
  assert.equal(await f.summary.innerText(), "1 file selected");
  await row("/project/docs").click({ button: "right" });
  assert.equal(await menu.getByRole("menuitem", { name: "Copy project path", exact: true }).isVisible(), true);
  assert.equal(await f.summary.innerText(), "1 file selected"); await page.keyboard.press("Escape");
  await page.evaluate(() => { window.copyDenied = true; });
  await bar.getByRole("button", { name: "Copy 1 path", exact: true }).click();
  await page.locator(".toast-stack").getByText("Copy failed. Try again.", { exact: true }).waitFor();
  assert.equal(await f.summary.innerText(), "1 file selected");
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  await page.evaluate(() => { window.copyDenied = false; });
  await bar.getByRole("button", { name: "Copy 1 path", exact: true }).click();
  await page.waitForFunction(() => window.batchCopies.length === 1);
  assert.deepEqual(await page.evaluate(() => window.batchCopies), [filePath(2)]);
  await page.getByRole("button", { name: "Dismiss notification", exact: true }).click();

  const large = "é".repeat(32760);
  await f.prompt.fill(large); await f.prompt.evaluate(node => node.setSelectionRange(node.value.length - 1, node.value.length, "backward"));
  const selection = () => f.prompt.evaluate(node => [node.value, node.selectionStart, node.selectionEnd, node.selectionDirection]);
  const before = await selection();
  await bar.getByRole("button", { name: "Add 1 reference to chat", exact: true }).click();
  await bar.getByRole("alert").waitFor(); assert.match(await bar.getByRole("alert").innerText(), /64 KB/u);
  assert.deepEqual(await selection(), before); assert.equal(await f.summary.innerText(), "1 file selected");
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 800 }); await settle(page);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme); await settle(page);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      for (const button of await bar.getByRole("button").all()) assert.equal(await button.evaluate(node => {
        const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.height >= 28;
      }), true);
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `tree-selection-${theme}-${width}.png`), scale: "css" });
    }
  }
  await page.setViewportSize({ width: 1121, height: 800 });
  await f.prompt.fill(draft); await f.prompt.evaluate(node => { node.setSelectionRange(7, 11, "backward"); node.readOnly = true; });
  const readOnly = await selection(); await bar.getByRole("button", { name: "Add 1 reference to chat", exact: true }).click();
  assert.deepEqual(await selection(), readOnly); assert.equal(await f.summary.innerText(), "1 file selected");
  await f.prompt.evaluate(node => { node.readOnly = false; });
  // A focus handler changes the selection session while retaining the same draft.
  await f.prompt.evaluate(node => node.addEventListener("focus", () => {
    document.querySelector('[data-path="/project/file-003.txt"]').click();
  }, { once: true }));
  await bar.getByRole("button", { name: "Add 1 reference to chat", exact: true }).click();
  assert.equal(await f.prompt.inputValue(), draft); assert.equal(await f.summary.innerText(), "2 files selected");
  await page.setViewportSize({ width: 390, height: 800 }); await settle(page);
  await bar.getByRole("button", { name: "Add 2 references to chat", exact: true }).focus();
  await page.keyboard.down("Enter"); await page.locator("#file-viewer").waitFor({ state: "hidden" });
  await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await f.prompt.inputValue(), "Review " + [filePath(2), filePath(3)].map(reference).join(" ") + " please");
  await f.prompt.press("Control+z"); assert.equal(await f.prompt.inputValue(), draft);
  assert.equal(f.counts("previewFile").length, 0); assert.equal(f.counts("ask").length, 0); assert.equal(f.fixture.exchanges.length, 0);
  assert.deepEqual(f.counts("listFolder").map(command => command.path), ["/project"]);
  await f.desktop.close(true);
});
