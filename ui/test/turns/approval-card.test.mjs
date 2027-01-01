import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

test("approval options and local keys preserve the exact request, draft and one decision", {
  skip: process.platform !== "win32", timeout: 85000,
}, async t => {
  const { fixture, launch } = await session(t), desktop = await launch(), { page } = desktop;
  const decisions = [], stops = [], requests = [];
  const url = "https://example.com/review?q=one#details";
  const reason = `Review (${url}), then decide. <script>literal</script> javascript:alert(1) https://user:secret@example.com/private`;
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    server.onMessage(frame => {
      const wire = JSON.parse(frame);
      if (wire.kind === "turn" && wire.event.kind === "permission") {
        requests.push(structuredClone(wire));
        wire.event.details.push(["Reason", reason]);
        socket.send(JSON.stringify(wire));
      } else socket.send(frame);
    });
  });
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => {
    const message = JSON.parse(String(payload));
    if (message.kind === "decide") decisions.push(message);
    if (message.kind === "stop") stops.push(message);
  }));
  await page.reload(); await chooseModel(page);
  await page.evaluate(async () => {
    const fetch = window.fetch;
    window.reasonOpens = [];
    window.fetch = (resource, options) => {
      const url = new URL(String(resource));
      if (url.hostname === "ipc.localhost" && decodeURIComponent(url.pathname) === "/plugin:opener|open_url") {
        window.reasonOpens.push(JSON.parse(options.body).url);
        return Promise.resolve(new Response("Intercepted browser opening", {
          headers: { "Content-Type": "text/plain", "Tauri-Response": "error" },
        }));
      }
      return fetch(resource, options);
    };
    await window.__TAURI_INTERNALS__.invoke("plugin:opener|open_url", { url: "file:///interception-probe" }).catch(() => {});
    if (window.reasonOpens.join() !== "file:///interception-probe") throw Error("Opener interception failed");
    window.reasonOpens = [];
    navigator.clipboard.writeText = async value => { window.reasonCopied = value; };
  });
  const path = "/" + "long-request-".repeat(12) + "secret.txt", prompt = page.locator("#prompt");
  fixture.requestCommands({ path, offset: 1, limit: 1 });
  await prompt.fill("Review this exact request"); await page.locator("#send").click();
  const card = page.getByRole("region", { name: "Permission requested · Read", exact: true });
  await card.waitFor(); assert.ok(await card.getByText(path, { exact: true }).isVisible());
  assert.equal(await card.getByRole("menuitem").count(), 0);
  await prompt.fill("Keep my unsent draft"); await prompt.focus(); await prompt.press("Escape");
  assert.equal(decisions.length, 0);
  const link = card.getByRole("link", { name: url, exact: true });
  assert.equal(await card.getByRole("link").count(), 1);
  assert.equal(await card.locator("dd").last().textContent(), reason);
  assert.equal(await card.locator("a[href],script,img,iframe").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.reasonOpens), []);
  await link.click();
  const failure = page.locator(".toast").filter({ hasText: "Couldn’t open the link" });
  await failure.getByRole("button", { name: "Retry opening link" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.reasonOpens), [url]);
  await failure.getByRole("button", { name: "Retry opening link" }).click();
  await page.waitForFunction(() => window.reasonOpens.length === 2);
  await failure.getByRole("button", { name: "Copy link", exact: true }).click();
  assert.equal(await page.evaluate(() => window.reasonCopied), url);
  await failure.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  await link.focus(); await link.press("Enter");
  await failure.getByRole("button", { name: "Retry opening link" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.reasonOpens), [url, url, url]);
  await failure.getByRole("button", { name: "Dismiss notification", exact: true }).click();
  await link.press("Shift+F10");
  await page.getByRole("menu", { name: "Link actions", exact: true }).getByRole("menuitem", { name: "Copy link", exact: true }).click();
  assert.equal(await page.evaluate(() => window.reasonCopied), url);
  assert.equal(decisions.length, 0, "opening, retrying and copying Reason links never approve or deny");
  assert.equal(stops.length, 0);
  assert.equal(await prompt.inputValue(), "Keep my unsent draft");
  const trigger = card.getByRole("button", { name: "Approval options", exact: true });
  const menu = page.getByRole("menu", { name: "Approval options", exact: true });
  await trigger.click(); await menu.waitFor(); await menu.press("Escape");
  assert.ok(await trigger.evaluate(node => document.activeElement === node));
  await trigger.press("Enter"); await menu.waitFor(); assert.equal(decisions.length, 0);
  await menu.press("Escape");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const width of [1121, 390]) {
      await page.setViewportSize({ width, height: 900 }); await card.scrollIntoViewIfNeeded();
      await link.scrollIntoViewIfNeeded();
      assert.equal(await card.evaluate(node => getComputedStyle(node).borderRadius), "20px");
      assert.ok(await card.evaluate(node => node.scrollWidth <= node.clientWidth));
      if (width === 390) assert.equal(await card.locator(".approval-actions").evaluate(node => getComputedStyle(node).flexDirection), "column");
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `approval-card-${theme}-${width}.png`), scale: "css" });
    }
  }
  await card.focus();
  await card.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await card.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  assert.equal(decisions.length, 0); await card.press("Escape");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.equal(decisions.length, 1); assert.equal(decisions[0].decision, "deny");
  assert.deepEqual(decisions[0], { kind: "decide", key: requests[0].key,
    step: requests[0].event.step, request: requests[0].event.request, decision: "deny" });
  assert.equal(await page.locator(".permission-details a.web-link").count(), 1, "completed details retain the same Reason link");
  assert.equal(stops.length, 0); assert.equal(await prompt.inputValue(), "Keep my unsent draft");
  fixture.finish(" denied"); await page.locator(".answer-actions").waitFor();
  fixture.requestCommands({ target_directory: "/" });
  await prompt.fill("Allow this one listing"); await page.getByRole("button", { name: "Send", exact: true }).click();
  const next = page.getByRole("region", { name: "Permission requested · ListDir", exact: true });
  await next.waitFor(); await next.focus(); await next.press("Enter");
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(decisions.map(message => message.decision), ["deny", "once"]);
  fixture.finish(" allowed"); await page.locator(".answer-actions").last().waitFor();
  await desktop.close(true);
});
