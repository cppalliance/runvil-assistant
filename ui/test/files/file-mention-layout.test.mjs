import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
test("long similar file mentions remain readable, scrollable and exact without digit shortcuts", { skip: process.platform !== "win32", timeout: 90000 }, async t => {
  const { profile, launch, fixture } = await session(t), project = join(profile, "Project");
  await mkdir(project); await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ selected: 0,
    items: [{ text: "Review suffix", project: "p", model: "" }], projects: [{ id: "p", name: "Project", path: toNamespacedPath(project) }],
  })));
  const long = "shared-directory-with-a-long-common-prefix/".repeat(18);
  const paths = Array.from({ length: 12 }, (_, i) => `/project/${i < 2 ? long : "src/"}variant-${i}/report123-${i < 2 ? "long-common-filename-prefix-".repeat(4) : ""}${i}.txt`);
  const desktop = await launch(), { page } = desktop, commands = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame); commands.push(command);
      if (command.kind === "findFiles") { client.send(JSON.stringify({ kind: "fileMatches", id: command.id, paths: paths.filter(path => path.includes(command.query)) })); return; }
      server.send(frame);
    });
  });
  await page.reload();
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
  const prompt = page.locator("#prompt"), menu = page.locator("#file-mentions"), options = menu.getByRole("option");
  const selected = menu.getByRole("option", { selected: true });
  async function open() {
    await prompt.fill("Review suffix"); await prompt.evaluate(node => node.setSelectionRange(7, 7));
    await page.keyboard.type("@report"); await options.last().waitFor(); assert.equal(await options.count(), 12);
  }
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    for (const expanded of [false, true]) {
      if ((await page.locator("#expand-prompt").getAttribute("aria-expanded") === "true") !== expanded) await page.locator("#expand-prompt").click();
      await open();
      assert.equal(await options.first().getAttribute("aria-label"), paths[0]);
      assert.equal(await options.first().getAttribute("title"), paths[0].slice(9));
      assert.equal(await options.first().locator("small").textContent(), paths[0].slice(9, paths[0].lastIndexOf("/")));
      assert.equal(await options.first().evaluate(node => [...node.querySelectorAll("span,small")].every(part => {
        const style = getComputedStyle(part); return style.whiteSpace === "normal" && part.scrollWidth <= part.clientWidth;
      })), true);
      if (process.env.ASSISTANT_SCREENSHOT) {
        await page.evaluate(() => { document.documentElement.dataset.theme = "light"; }); await settle(page);
        await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `mention-long-start-${width}-${expanded}.png`), scale: "css" });
      }
      // A row taller than the popup can be read to its final directory segment by scrolling.
      await options.first().locator("small").evaluate(node => {
        const popup = document.querySelector("#file-mentions");
        popup.scrollTop += node.getBoundingClientRect().bottom - popup.getBoundingClientRect().bottom + 8;
      });
      assert.equal(await options.first().locator("small").evaluate(node => {
        const p = document.querySelector("#file-mentions").getBoundingClientRect(), r = node.getBoundingClientRect();
        return r.bottom <= p.bottom && r.bottom > p.top;
      }), true);
      if (process.env.ASSISTANT_SCREENSHOT) {
        await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await settle(page);
        await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `mention-long-end-${width}-${expanded}.png`), scale: "css" });
      }
      await prompt.press("Control+p"); assert.equal(await selected.getAttribute("aria-label"), paths[11]); await settle(page);
      assert.equal(await selected.evaluate(node => {
        const r = node.getBoundingClientRect(), p = document.querySelector("#file-mentions").getBoundingClientRect();
        return r.top >= p.top && r.bottom <= p.bottom;
      }), true);
      for (const theme of ["light", "dark"]) {
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme); await settle(page);
        const geometry = await menu.evaluate(node => { const r = node.getBoundingClientRect(); return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:innerWidth, height:innerHeight }; });
        assert.ok(geometry.left >= 0 && geometry.right <= geometry.width && geometry.top >= 0 && geometry.bottom <= geometry.height, JSON.stringify({width,expanded,geometry}));
        if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `mention-${theme}-${width}-${expanded ? "expanded" : "compact"}.png`), scale: "css" });
      }
      await prompt.press("Enter");
      const expected = `Review [report123-11.txt](${paths[11]}) suffix`;
      assert.equal(await prompt.inputValue(), expected);
      assert.deepEqual(await prompt.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, expected.indexOf("suffix"), expected.indexOf("suffix")]);
      await prompt.fill("Only @variant-11"); await options.first().waitFor();
      assert.equal(await options.count(), 1);
      assert.ok((await menu.boundingBox()).height < 140, "one short result keeps its natural height");
      await prompt.press("Escape"); await menu.waitFor({ state: "hidden" });
    }
  }
  await open();
  for (const digit of ["1", "2", "3"]) await prompt.press(digit);
  assert.equal(await prompt.inputValue(), "Review @report123suffix"); await options.last().waitFor();
  await prompt.press("Escape"); await menu.waitFor({ state: "hidden" });
  await page.keyboard.type(" prose"); assert.equal(await menu.isHidden(), true);
  await page.keyboard.type(" @report"); await options.last().waitFor();
  assert.equal(await prompt.inputValue(), "Review @report123 prose @reportsuffix");
  assert.deepEqual(commands.filter(c => ["previewFile", "ask", "askQueued", "steer"].includes(c.kind)), []);
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
});
