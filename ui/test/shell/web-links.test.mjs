import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

async function destination(t) {
  const requests = [];
  const marker = "/assistant-link-" + crypto.randomUUID();
  const server = createServer((request, response) => {
    requests.push(request.url);
    response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" })
      .end("<!doctype html><title>Assistant source-link test</title><p>Owned browser-opening fixture.</p>");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  return { url: "http://127.0.0.1:" + server.address().port + marker, requests, marker };
}

async function answer(page, fixture, text) {
  await chooseModel(page);
  await page.locator("#prompt").fill("Find useful sources");
  await page.locator("#prompt").press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish("\n\n" + text);
  await page.locator(".answer-actions").waitFor();
}

test("answer sources remain searchable and selectable, copy explicitly, survive reload and never load resources", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const target = await destination(t);
  const { fixture, launch } = await session(t);
  let desktop = await launch(), { page } = desktop;
  await page.evaluate(async () => {
    const fetch = window.fetch;
    window.attemptedSourceOpens = [];
    let probe = true;
    window.fetch = (resource, options) => {
      const url = new URL(String(resource));
      if (url.hostname === "ipc.localhost" && decodeURIComponent(url.pathname) === "/plugin:opener|open_url") {
        const args = JSON.parse(options.body);
        if (probe || (/^https?:/i.test(args.url) && !args.with)) {
          window.attemptedSourceOpens.push(args.url);
          return Promise.resolve(new Response("Browser opening blocked in ordinary tests", {
            headers: { "Content-Type": "text/plain", "Tauri-Response": "error" },
          }));
        }
      }
      return fetch(resource, options);
    };
    await window.__TAURI_INTERNALS__.invoke("plugin:opener|open_url", { url: "file:///interception-probe" }).catch(() => {});
    if (window.attemptedSourceOpens.join() !== "file:///interception-probe") throw Error("Opener interception failed; no link interactions are safe");
    window.attemptedSourceOpens = [];
    probe = false;
  });
  const url = target.url + "?q=one#section";
  await answer(page, fixture, "Read [Documentation](" + url + ") and [Reference][ref].\n\n"
    + "[ref]: " + target.url + "/reference\n\n"
    + "[Unsafe](javascript:alert(1)) [File](file:///project/private) [Mail](mailto:example@example.com) "
    + "[Relative](/socket) ![Remote image](" + target.url + "/image) <script>throw Error('untrusted')</script>");
  const link = page.getByRole("link", { name: "Documentation", exact: true });
  await link.waitFor();
  assert.equal(await page.locator(".answer a[href], .answer img, .answer script, .answer iframe").count(), 0);
  assert.equal(await page.locator(".answer").getByRole("link").count(), 2);
  const prompt = page.locator("#prompt");
  await prompt.fill("Keep this draft while checking sources");
  await link.scrollIntoViewIfNeeded();
  const bounds = await link.boundingBox();
  await page.mouse.move(bounds.x + 1, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width - 1, bounds.y + bounds.height / 2, { steps: 12 });
  await page.mouse.up();
  const selected = await page.evaluate(() => window.getSelection()?.toString().trim());
  assert.deepEqual(await page.evaluate(() => window.attemptedSourceOpens), [], "Dragging a link never opens it");
  assert.ok(selected && selected.includes("ocumentatio"), "Link labels remain normal selectable answer content");
  await page.keyboard.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in chat" });
  await find.waitFor();
  assert.equal(await find.inputValue(), selected);
  await find.fill("Documentation");
  await page.waitForFunction(() => document.querySelector("#find output")?.textContent === "1 / 1 results");
  await page.keyboard.press("Escape");
  await link.evaluate(node => {
    const range = document.createRange(); range.selectNodeContents(node);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
  });
  await page.locator("#add-quote").click();
  await page.locator("#quotes").getByText("1 selection", { exact: true }).click();
  await page.locator(".quote-preview").getByText("“Documentation”", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Remove selected text attachment" }).click();
  assert.equal(await prompt.inputValue(), "Keep this draft while checking sources");
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copiedSourceUrl = text; }; });
  await link.focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Link actions", exact: true });
  await menu.getByRole("menuitem", { name: "Copy link", exact: true }).click();
  await page.locator(".toast-stack").getByText("Copied link", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copiedSourceUrl), url);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error("clipboard denied"); }; });
  await link.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Copy link", exact: true }).click();
  await page.locator(".toast-stack").getByText("Failed to copy link", { exact: true }).waitFor();
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copiedSourceUrl = text; }; });
  await link.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Copy link", exact: true }).click();
  await page.locator(".toast-stack").getByText("Copied link", { exact: true }).waitFor();

  const rejected = await page.evaluate(async () => {
    if (!window.__TAURI_INTERNALS__) throw Error("Native host is required");
    const requests = [
      ["plugin:opener|open_url", { url: "file:///C:/never-open-this" }],
      ["plugin:opener|open_url", { url: "mailto:never-open@example.com" }],
      ["plugin:opener|open_url", { url: "https://example.com", with: "never-run-this-program" }],
      ["plugin:opener|open_path", { path: "C:/never-open-this" }],
    ];
    return Promise.all(requests.map(async ([command, args]) => {
      try { await window.__TAURI_INTERNALS__.invoke(command, args); return false; } catch { return true; }
    }));
  });
  assert.deepEqual(rejected, [true, true, true, true]);
  assert.deepEqual(await page.evaluate(() => window.attemptedSourceOpens), []);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await link.focus();
  await page.keyboard.press("Enter");
  const failure = page.locator(".toast").filter({ hasText: "Couldn’t open the link" });
  await failure.getByText("Couldn’t open the link in your browser. Try again or copy its address.", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.attemptedSourceOpens), [url]);
  await failure.getByRole("button", { name: "Retry opening link" }).click();
  await failure.getByRole("button", { name: "Copy link", exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.attemptedSourceOpens), [url, url]);
  await failure.getByRole("button", { name: "Copy link", exact: true }).click();
  assert.equal(await page.evaluate(() => window.copiedSourceUrl), url);
  await failure.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  assert.equal(await prompt.inputValue(), "Keep this draft while checking sources");
  assert.equal(fixture.exchanges.length, 1);
  assert.deepEqual(target.requests, [], "Rendering, selection, Find, quoting and Copy must not open or fetch source URLs");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "answer-links.png"), scale: "css" });
    await page.setViewportSize({ width: 390, height: 680 });
    await link.click({ button: "right" });
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "answer-link-menu-narrow.png"), scale: "css" });
    await page.keyboard.press("Escape");
  }
  await desktop.close(true);
  desktop = await launch(); ({ page } = desktop);
  await page.locator("nav .chat").filter({ hasText: "Find useful sources" }).click();
  await page.getByRole("link", { name: "Reference", exact: true }).waitFor();
  assert.deepEqual(await page.locator(".answer a.web-link").evaluateAll(nodes => nodes.map(node => node.dataset.url)),
    [url, target.url + "/reference"]);
  assert.deepEqual(target.requests, []);
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});

// Opt-in only: coordinate closing the exact newly opened browser tab using its
// printed unique loopback URL. The ordinary desktop suite never launches it.
test("explicit native opening reaches the owned loopback browser page and preserves Assistant", {
  skip: process.platform !== "win32" || process.env.ASSISTANT_TEST_OPEN_LINK !== "1", timeout: 30000,
}, async t => {
  const target = await destination(t);
  const { fixture, launch } = await session(t);
  const desktop = await launch(), { page } = desktop;
  await answer(page, fixture, "[Open owned fixture](" + target.url + ")");
  await page.locator("#prompt").fill("Keep my draft in Assistant");
  const origin = page.url();
  console.log("BROWSER_FIXTURE_URL=" + target.url);
  await page.getByRole("link", { name: "Open owned fixture", exact: true }).click();
  for (let attempt = 0; !target.requests.includes(target.marker) && attempt < 100; attempt++) await delay(100);
  assert.ok(target.requests.includes(target.marker), "The system browser must reach the unique owned fixture");
  assert.equal(page.url(), origin);
  assert.equal(await page.locator("#prompt").inputValue(), "Keep my draft in Assistant");
  assert.equal(fixture.exchanges.length, 1);
  await desktop.close(true);
});
