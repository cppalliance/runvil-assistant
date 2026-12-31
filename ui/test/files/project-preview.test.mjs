import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("preview every chat in a folder and follow its activity without opening it", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { fixture, launch, profile } = await session(t);
  const projects = ["Runvil", "Teachpad"].map(name => ({
    name, id: name, path: toNamespacedPath(join(profile, name)),
  }));
  for (const project of projects) await mkdir(project.path);
  const state = join(profile, "state");
  await mkdir(state);
  const items = Array.from({ length: 7 }, (_, i) => ({
    text: "Chat " + i, project: "Runvil", pinned: i === 0, model: "",
  }));
  items.push({ text: "Other", project: "Teachpad", model: "" });
  await writeFile(join(state, "drafts.json"), JSON.stringify(savedState({ items, selected: 0, projects })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const editor = page.getByRole("textbox", { name: "Message" });
  const folder = page.getByRole("group", { name: "Runvil", exact: true });
  const trigger = folder.getByRole("button", { name: /^(Collapse|Expand) folder Runvil/ });
  const other = page.getByRole("button", { name: "Collapse folder Teachpad" });
  const card = page.getByRole("dialog", { name: "Project preview" });
  const closed = () => card.waitFor({ state: "hidden" });
  const check = async (name, counts) => {
    await card.getByText(name, { exact: true }).waitFor();
    await card.getByText(counts, { exact: true }).waitFor();
  };
  await trigger.hover();
  await check("Runvil", "7 chats");
  const row = await folder.locator(".project-row").boundingBox();
  assert.equal(Math.round((await page.locator("main").boundingBox()).x), 250);
  const box = await card.boundingBox();
  assert.ok(Math.abs(box.x - row.x - row.width - 3) < 1 && Math.abs(box.y - row.y - 1) < 1);
  assert.equal(await editor.inputValue(), "Chat 0");
  await card.hover();
  await page.keyboard.press("Escape");
  await closed();
  await trigger.click();
  await folder.locator("ul").waitFor({ state: "hidden" });
  await editor.click();
  await chooseModel(page);
  await editor.press("Enter");
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Other", exact: true }).click();
  await trigger.hover();
  await check("Runvil", "7 chats · 1 active");
  fixture.finish(" done");
  await check("Runvil", "7 chats · 1 unread");
  assert.equal(await editor.inputValue(), "Other");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-preview.png"), scale: "css" });
  }
  await other.hover();
  await check("Teachpad", "1 chat");
  await page.mouse.wheel(0, 80);
  await closed();
  await folder.getByRole("button", { name: "Start new chat in Runvil" }).click();
  await chooseModel(page);
  fixture.requestCommands({ target_directory: "/project" });
  await editor.fill("Check this");
  await editor.press("Enter");
  await page.getByRole("button", { name: "Allow once" }).waitFor();
  await trigger.hover();
  await check("Runvil", "8 chats · 1 waiting · 1 unread");
  await page.keyboard.press("Escape");
  await closed();
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" again");
  await page.getByText("Hello again").waitFor();

  await page.setViewportSize({ width: 390, height: 680 });
  await page.getByRole("button", { name: "Show sidebar" }).click();
  const options = folder.getByRole("button", { name: "Project options" });
  await options.focus();
  await page.keyboard.press("Shift+Tab");
  await check("Runvil", "8 chats · 1 unread");
  assert.ok(await trigger.evaluate(node => node === document.activeElement));
  const narrow = await card.boundingBox();
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-preview-narrow.png"), scale: "css" });
  }
  const anchor = await trigger.boundingBox();
  assert.ok(Math.round(narrow.x) >= 8 && Math.round(narrow.x + narrow.width) <= 382);
  assert.ok(narrow.y > anchor.y + anchor.height || narrow.y + narrow.height < anchor.y);
  await page.keyboard.press("Tab");
  await closed();
  await options.click();
  await page.getByRole("menuitem", { name: "Remove project" }).waitFor();
  assert.ok(await card.isHidden());
  await page.keyboard.press("Escape");
  await desktop.close(true);
});
