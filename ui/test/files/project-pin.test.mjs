import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("pin folders separately from their chats, follow hidden work and restore the original order", {
  skip: process.platform !== "win32", timeout: 50000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const projects = ["Runvil", "Teachpad", "Docs"].map(name => ({
    id: name, name, path: toNamespacedPath(join(profile, name)),
  }));
  for (const project of projects) await mkdir(project.path);
  const state = join(profile, "state");
  await mkdir(state);
  const file = join(state, "drafts.json");
  const items = [
    { text: "Working draft", project: "Runvil", model: "" },
    { text: "Separate pin", project: "Runvil", model: "", pinned: true },
  ];
  await writeFile(file, JSON.stringify(savedState({ items, selected: 0, projects })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const folder = name => page.getByRole("group", { name, exact: true });
  const card = page.getByRole("dialog", { name: "Project preview" });
  const pinned = page.locator("#pinned-projects");
  const heading = page.locator("#pinned-heading");
  const editor = page.getByRole("textbox", { name: "Message" });
  const names = section => section.locator(".folder span").allTextContents();
  await heading.click();
  await folder("Teachpad").locator(".folder").hover();
  await card.getByRole("button", { name: "Pin project" }).click();
  await pinned.getByText("Teachpad").waitFor();
  assert.equal(await editor.inputValue(), "Working draft");
  const runvil = folder("Runvil").locator(".folder");
  await runvil.click();
  await runvil.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin project" }).click();
  assert.deepEqual(await names(pinned), ["Teachpad", "Runvil"]);
  assert.deepEqual(await names(page.locator("#projects")), ["Docs"]);
  assert.equal(await runvil.getAttribute("aria-expanded"), "false");
  assert.ok(await page.getByRole("list", { name: "Pinned chats" }).getByText("Separate pin").isVisible());
  await runvil.press("ArrowRight");
  await card.getByText("2 chats").waitFor();
  await page.keyboard.press("Tab");
  const unpin = card.getByRole("button", { name: "Unpin project" });
  assert.ok(await unpin.evaluate(node => node === document.activeElement));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-pin.png"), scale: "css" });
  }
  await page.keyboard.press("Enter");
  assert.deepEqual(await names(page.locator("#projects")), ["Runvil", "Docs"]);
  await folder("Runvil").getByRole("button", { name: "Project options" }).click();
  await page.getByRole("menuitem", { name: "Pin project" }).press("p");
  await pinned.getByText("Runvil").waitFor();
  await desktop.close(true);
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(saved.projects, projects);
  assert.deepEqual(saved.appearance.pinnedProjects, ["Teachpad", "Runvil"]);
  const second = await launch();
  const view = second.page;
  const parent = view.locator("#pinned-group > .section-heading");
  const fold = view.locator("#pinned-heading");
  const prompt = view.locator("#prompt");
  await view.locator("#pinned-projects [aria-current]").filter({ hasText: "Working draft" }).waitFor();
  assert.deepEqual(await names(view.locator("#pinned-projects")), ["Teachpad", "Runvil"]);
  await chooseModel(view);
  fixture.requestCommands({ target_directory: "/project" });
  await prompt.press("Enter");
  await view.getByRole("button", { name: "Allow once" }).waitFor();
  await fold.click();
  await parent.getByRole("status", { name: "Needs approval" }).waitFor();
  await view.keyboard.press("Control+Alt+a");
  await view.locator("#pinned-projects .waiting").waitFor();
  await view.getByRole("button", { name: "Deny", exact: true }).click();
  await view.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  await view.locator("#pinned-chats").getByText("Separate pin").click();
  await fold.click();
  await parent.getByRole("status", { name: "Working" }).waitFor();
  fixture.finish(" from Runvil");
  await parent.getByRole("status", { name: "Unread" }).waitFor();
  await view.keyboard.press("Control+k");
  await view.locator("#query").fill("Working draft");
  await view.keyboard.press("Enter");
  await view.locator("#pinned-projects [aria-current]").waitFor();
  await view.getByText("Hello from Runvil").waitFor();
  await view.getByRole("button", { name: "Collapse folder Teachpad" }).click({ button: "right" });
  await view.getByRole("menuitem", { name: "Unpin project" }).click();
  await view.getByRole("button", { name: "Collapse folder Runvil" }).click({ button: "right" });
  await view.getByRole("menuitem", { name: "Remove project" }).click();
  await view.getByRole("button", { name: "Remove", exact: true }).click();
  await view.locator("#chats [aria-current]").waitFor();
  assert.deepEqual(await names(view.locator("#projects")), ["Teachpad", "Docs"]);
  await view.locator("#pinned-chats").getByText("Separate pin").waitFor();
  await second.close(true);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).appearance.pinnedProjects, []);
});
