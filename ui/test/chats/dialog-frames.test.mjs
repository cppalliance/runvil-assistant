import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { savedState, session } from "../desktop.mjs";

test("chat dialog frames fit both viewports and retain accessible appearance preferences", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { profile, launch } = await session(t);
  const project = { id: "dialogs", name: "Dialog project", path: toNamespacedPath(join(profile, "project")) };
  await mkdir(project.path);
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({ projects: [project], items: [], selected: null })));
  const desktop = await launch(), { page } = desktop;
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#connection")?.textContent === "" && !document.querySelector("#prompt")?.readOnly, undefined, { polling: 100 });
  await page.locator("#prompt").fill("Dialog visual target");
  await page.locator("#prompt").press("Control+Alt+r");
  await page.locator("#rename").waitFor();
  assert.equal(await page.locator("#rename input").evaluate(node => node === document.activeElement), true);
  await page.locator("#rename").getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await page.locator("#prompt").evaluate(node => node === document.activeElement), true);
  await page.locator("#prompt").press("Control+Shift+Delete");
  const remove = page.locator("#delete-chat");
  assert.equal(await remove.getByRole("button", { name: "Delete", exact: true }).evaluate(node => node === document.activeElement), true);
  await remove.getByRole("button", { name: "Cancel", exact: true }).click();

  const selectors = ["#rename", "#delete-chat", "#remove-project", ".archived-chats", "#activity-overview", "#switcher"];
  const open = async selector => {
    const sidebar = page.locator("#sidebar");
    if (selector === "#rename" || selector === "#delete-chat") {
      if (page.viewportSize().width < 720) {
        await page.waitForFunction(() => matchMedia("(width < 720px)").matches);
        if (await sidebar.isVisible()) await page.locator("#toggle").click();
        await sidebar.waitFor({ state: "hidden" });
        assert.equal(await page.locator("button.chat[aria-current]").isVisible(), false);
      }
      await page.locator("#prompt").press(selector === "#rename" ? "Control+Alt+r" : "Control+Shift+Delete");
    } else {
      if (!await sidebar.isVisible()) await page.locator("#toggle").click();
      if (selector === "#remove-project") {
        await page.getByRole("group", { name: "Dialog project", exact: true }).getByRole("button", { name: "Project options" }).click();
        await page.getByRole("menuitem", { name: "Remove project", exact: true }).click();
      } else await page.locator(selector === ".archived-chats" ? ".archived-chats-trigger" : selector === "#activity-overview" ? "#activity-toggle" : "#search").click();
    }
    try { await page.locator(selector).waitFor(); }
    catch (cause) {
      const state = await page.evaluate(() => ({ width: innerWidth, narrow: matchMedia("(width < 720px)").matches,
        sidebarHidden: document.querySelector("#sidebar")?.hidden, sidebarVisible: document.querySelector("#sidebar")?.checkVisibility(),
        focus: document.activeElement?.outerHTML, selected: document.querySelector("button.chat[aria-current]")?.outerHTML,
        inline: document.querySelector(".chat-rename-inline")?.outerHTML, dialogs: [...document.querySelectorAll("dialog[open]")].map(node => node.id) }));
      throw new Error(JSON.stringify({ selector, ...state }), { cause });
    }
  };
  const close = async selector => {
    await page.keyboard.press("Escape");
    await page.locator(selector).waitFor({ state: "hidden" });
  };
  const snapshot = dialog => dialog.evaluate(node => {
    const css = getComputedStyle(node), box = node.getBoundingClientRect();
    return { radius: css.borderRadius, width: box.width, maxWidth: css.maxWidth, left: box.left, right: box.right,
      height: box.height, top: box.top, bottom: box.bottom, background: css.backgroundColor,
      blur: css.backdropFilter, border: css.borderTopWidth, color: css.color, borderColor: css.borderTopColor,
      animation: css.animationName, shadow: css.boxShadow };
  });
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    await page.waitForFunction(open => document.querySelector("#toggle")?.getAttribute("aria-expanded") === String(open), width >= 720);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      for (const selector of selectors) {
        const dialog = page.locator(selector);
        await open(selector);
        await dialog.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
        const state = await snapshot(dialog);
        assert.equal(state.radius, selector === "#switcher" ? "24px" : "16px");
        assert.ok(Math.abs(state.width - Math.min(selector === "#switcher" ? 520 : 420, width * .92)) < 1, JSON.stringify({ selector, viewport: width, theme, ...state }));
        assert.ok(state.left >= 0 && state.right <= width && state.top >= 0 && state.bottom <= 758, JSON.stringify(state));
        assert.equal(state.blur, "blur(20px)");
        if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `dialog-${selector.slice(1)}-${theme}-${width}.png`), scale: "css" });
        await close(selector);
      }
    }
  }
  const protocol = await page.context().newCDPSession(page);
  await protocol.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  assert.equal(await page.evaluate(() => matchMedia("(prefers-reduced-transparency: reduce)").matches), true);
  await open("#rename");
  const reduced = await snapshot(page.locator("#rename"));
  assert.equal(reduced.blur, "none");
  assert.equal(reduced.animation, "none");
  assert.match(reduced.background, /^rgb\(/, "Reduced transparency uses an opaque surface");
  if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "dialog-reduced-390.png"), scale: "css" });
  await close("#rename");
  await protocol.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  for (const selector of selectors) {
    const dialog = page.locator(selector); await open(selector);
    const state = await snapshot(dialog);
    assert.equal(state.blur, "none"); assert.equal(state.shadow, "none");
    assert.ok(parseFloat(state.border) > 0); assert.notEqual(state.borderColor, state.background);
    assert.notEqual(state.color, state.background);
    if (selector === "#rename" && process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "dialog-forced-colors-390.png"), scale: "css" });
    await close(selector);
  }
  await protocol.detach();
  await desktop.close(true);
});
