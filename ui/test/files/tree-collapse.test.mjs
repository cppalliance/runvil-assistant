import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
test("Collapse all preserves preview, draft, checked paths and cache across pending replies and explicit failed reopen", { skip: process.platform !== "win32", timeout: 80000 }, async t => {
  const { profile, launch, fixture } = await session(t), project = join(profile, "Project");
  await mkdir(join(project, "a", "nested"), { recursive: true }); await mkdir(join(project, "late")); await mkdir(join(project, "retry"));
  await writeFile(join(project, "a", "nested", "x.txt"), "Keep preview"); await writeFile(join(project, "root.txt"), "Root preview");
  await writeFile(join(project, "late", "late.txt"), "Late preview"); await writeFile(join(project, "retry", "ok.txt"), "Recovered");
  await mkdir(join(profile, "state")); await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ selected: 0, items: [{ text: "Keep draft", project: "p", model: "" }], projects: [{ id: "p", name: "Project", path: toNamespacedPath(project) }] })));
  const desktop = await launch(), { page } = desktop, commands = [], late = Promise.withResolvers(); let retries = 0;
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "listFolder" && command.path === "/project/late") { late.resolve(() => server.send(frame)); return; }
      if (command.kind === "listFolder" && command.path === "/project/retry" && ++retries === 1) {
        client.send(JSON.stringify({ kind: "folder", id: command.id, entries: null, error: "Folder unavailable" })); return;
      }
      server.send(frame);
    });
  });
  await page.reload(); await page.setViewportSize({ width: 1121, height: 800 });
  await page.evaluate(async () => {
    const original = window.fetch; let intercepted = 0;
    window.fetch = (resource, request) => {
      const url = new URL(String(resource));
      if (url.hostname !== "ipc.localhost" || decodeURIComponent(url.pathname) !== "/save_text_copy") return original(resource, request);
      intercepted++; return Promise.resolve(new Response(JSON.stringify({ kind: "noSelection" }), { headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } }));
    };
    await window.__TAURI_INTERNALS__.invoke("save_text_copy", { text: null, suggestedName: null }).catch(() => {});
    if (intercepted !== 1) throw Error("Save interception failed");
  });
  await page.locator("#toggle-panel").click();
  const panel = page.locator("#project-files"), row = path => panel.locator(`[data-path="/project/${path}"]:visible`);
  const collapse = panel.getByRole("button", { name: "Collapse all folders", exact: true });
  const bar = panel.locator(".tree-selection"), prompt = page.locator("#prompt"), filter = panel.locator("input");
  await row("a").waitFor(); assert.equal(await collapse.isDisabled(), true);
  await row("a").click(); await row("a/nested").click(); await row("a/nested/x.txt").click();
  await page.locator("#file-source").getByText("Keep preview", { exact: true }).waitFor();
  await bar.getByRole("button", { name: "Select files", exact: true }).click(); await row("a/nested/x.txt").click();
  await row("a/nested/x.txt").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add to chat", exact: true }).evaluate(node => { window.oldAdd = node.onclick; });
  await page.keyboard.press("Escape"); await row("late").click(); const release = await late.promise;
  await collapse.focus(); await page.keyboard.down("Enter"); await page.keyboard.down("Enter"); await page.keyboard.up("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.path), "/project/a");
  assert.equal(await collapse.isDisabled(), true); assert.equal(await row("a").getAttribute("aria-expanded"), "false");
  assert.equal(await bar.getByRole("status").innerText(), "1 file selected · 1 outside this view");
  await page.evaluate(() => window.oldAdd()); assert.equal(await prompt.inputValue(), "Keep draft");
  release(); await settle(page); assert.equal(await row("late").getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Enter"); await row("a/nested").waitFor(); assert.equal(await row("a/nested").getAttribute("aria-expanded"), "false");
  await row("a/nested").click(); await row("a/nested/x.txt").waitFor();
  assert.equal(await row("a/nested/x.txt").getAttribute("aria-selected"), "true");
  await row("retry").click(); await panel.getByRole("alert").getByText(/Collapse and reopen/).waitFor();
  await collapse.click(); await row("retry").click(); await row("retry/ok.txt").waitFor(); assert.equal(retries, 2);
  await filter.fill("root"); await row("root.txt").waitFor(); assert.equal(await collapse.isHidden(), true);
  await filter.press("Escape"); assert.equal(await row("retry").getAttribute("aria-expanded"), "true");
  await row("root.txt").focus(); await page.keyboard.press("Shift+Space");
  assert.equal(await bar.getByRole("status").innerText(), "2 files selected · 1 outside this view");
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 800 }); await settle(page);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme); await settle(page);
      assert.equal(await collapse.evaluate(node => { const r = node.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 28; }), true);
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `tree-collapse-${theme}-${width}.png`), scale: "css" });
    }
  }
  assert.equal(await prompt.inputValue(), "Keep draft"); assert.equal(await page.locator("#file-source").innerText(), "Keep preview");
  assert.deepEqual(commands.filter(c => c.kind === "previewFile").map(c => c.path), ["/project/a/nested/x.txt"]);
  assert.deepEqual(commands.filter(c => c.kind === "listFolder").map(c => c.path), ["/project", "/project/a", "/project/a/nested", "/project/late", "/project/retry", "/project/retry"]);
  assert.equal(fixture.exchanges.length, 0); assert.equal(commands.filter(c => c.kind === "ask").length, 0);
  await desktop.close(true);
});
