import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session, savedState } from "../desktop.mjs";

test("rename a local project while keeping the same folder, chats and approvals", {
  skip: process.platform !== "win32", timeout: 50000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const projects = ["Original", "Other"].map(name => ({ id: name, name, path: toNamespacedPath(join(profile, name)) }));
  for (const project of projects) await mkdir(project.path);
  await writeFile(join(projects[0].path, "note.txt"), "same folder");
  const state = join(profile, "state");
  await mkdir(state);
  const file = join(state, "drafts.json");
  const items = [{ text: "Keep this draft", project: "Original", model: "", pinned: true }];
  await writeFile(file, JSON.stringify(savedState({ items, selected: 0, projects })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  let disconnect = false;
  const sent = [];
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      const data = JSON.parse(frame);
      if (data.kind === "renameProject") sent.push(data);
      server.send(frame);
    });
    server.onMessage(async frame => {
      if (disconnect && JSON.parse(frame).kind === "projectRenamed") {
        disconnect = false;
        await Promise.all([socket.close(), server.close()]);
      } else socket.send(frame);
    });
  });
  await page.reload();
  const folder = page.locator(".project").first();
  const trigger = folder.locator(".folder");
  const title = page.locator("#project-name");
  const editor = page.getByRole("textbox", { name: "Message" });
  const card = page.getByRole("dialog", { name: "Project preview" });
  const input = card.getByRole("textbox", { name: "Project name" });
  const label = value => card.getByRole("button", { name: value, exact: true });
  const renamed = async value => {
    await trigger.getByText(value, { exact: true }).waitFor();
    assert.equal(await folder.getAttribute("aria-label"), value);
    assert.equal(await trigger.getAttribute("aria-label"), "Collapse folder " + value);
    assert.equal(await title.innerText(), value);
    assert.equal(await editor.inputValue(), "Keep this draft");
  };
  await renamed("Original");
  await trigger.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename project", exact: true }).click();
  assert.deepEqual(await input.evaluate(node => [node.selectionStart, node.selectionEnd]), [0, 8]);
  await input.fill("Cancel me");
  await input.press("Escape");
  await label("Original").waitFor();
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "hidden" });
  assert.equal(sent.length, 0);
  for (const unavailable of ["hidden", "inert", "replaced"]) {
    await folder.locator(".folder-options").click();
    const action = page.getByRole("menuitem", { name: "Rename project", exact: true });
    assert.equal(await action.evaluate((item, unavailable) => {
      const button = item.closest(".project").querySelector(".folder");
      const replacement = button.cloneNode(true);
      if (unavailable === "replaced") button.replaceWith(replacement);
      else button.setAttribute(unavailable, "");
      try {
        item.click();
        return document.querySelector("#project-preview").matches(":popover-open");
      } finally {
        if (unavailable === "replaced") replacement.replaceWith(button);
        else button.removeAttribute(unavailable);
      }
    }, unavailable), false, "a stale menu cannot rename a hidden, inert, or same-name replacement opener");
  }
  const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme);
  for (const width of [1121, 390]) {
    await page.setViewportSize({ width, height: 758 });
    if (width === 390) await page.getByRole("button", { name: "Show sidebar" }).click();
    for (const theme of ["light", "dark"]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await folder.locator(".folder-options").click();
      await page.getByRole("menuitem", { name: "Rename project", exact: true }).click();
      const bounds = await card.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1
        && bounds.y + bounds.height <= 759, JSON.stringify(bounds));
      assert.ok(await input.evaluate(node => node === document.activeElement));
      assert.equal(await input.inputValue(), "Original");
      if (process.env.ASSISTANT_SCREENSHOT) await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, `project-rename-${theme}-${width}.png`), scale: "css" });
      await input.press("Escape");
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "hidden" });
    }
  }
  await page.evaluate(theme => {
    if (theme === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, originalTheme);
  await page.setViewportSize({ width: 1121, height: 758 });
  assert.equal(sent.length, 0);
  await folder.locator(".folder-options").press("Enter");
  await page.getByRole("menuitem", { name: "Rename project", exact: true }).press("Enter");
  await input.fill(" Other ");
  await input.press("Enter");
  await page.getByText(/Failed to rename project/).waitFor();
  await renamed("Original");
  assert.ok(await input.isHidden(), "server rejection exits editing before a deliberate retry");
  await label("Original").click();
  await input.fill("  New name  ");
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../project-rename.png"), scale: "css" });
  }
  await editor.click();
  await renamed("New name");
  assert.equal(sent.length, 2);
  assert.ok(await page.getByText(/Failed to rename project/).isHidden());
  await trigger.hover();
  await label("New name").click();
  await input.fill("Design");
  disconnect = true;
  await input.press("Enter");
  await renamed("Design");
  assert.equal(sent.length, 3);
  assert.deepEqual(sent.at(-1), { kind: "renameProject", id: "Original", name: "Design" });
  assert.equal(fixture.exchanges.length, 0);
  await desktop.close(true);
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(saved.projects, [{ ...projects[0], name: "Design" }, projects[1]]);
  assert.ok(saved.items[0].pinned);
  assert.equal(saved.items[0].project, "Original");

  const second = await launch();
  const next = second.page;
  await next.getByRole("button", { name: "Start new chat in Design" }).click();
  await chooseModel(next);
  const prompt = next.getByRole("textbox", { name: "Message" });
  await prompt.fill("Read the note");
  fixture.requestCommands({ path: "/project/note.txt" });
  await prompt.press("Enter");
  const approval = next.getByRole("region", { name: "Permission requested · Read" });
  await approval.getByText("/project/note.txt", { exact: true }).waitFor();
  await next.getByRole("button", { name: "Collapse folder Design" }).hover();
  const preview = next.getByRole("dialog", { name: "Project preview" });
  await preview.getByRole("button", { name: "Design" }).click();
  const field = preview.getByRole("textbox");
  await field.fill("Unsafe timing");
  await field.press("Enter");
  await next.getByText(/Finish or stop.*renaming/).waitFor();
  await approval.getByRole("button", { name: "Allow once" }).click();
  await next.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.match(JSON.stringify(fixture.exchanges.at(-1).messages.at(-1)), /same folder/);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges.at(-1).messages), /Design|Original|Unsafe timing/);
  fixture.finish(" checked");
  await next.getByText("Hello checked").waitFor();
  assert.equal(await readFile(join(projects[0].path, "note.txt"), "utf8"), "same folder");
  await second.close(true);
});

test("a pending project approval only blocks changes to its own project", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const projects = ["Working", "Idle"].map(name => ({ id: name, name, path: toNamespacedPath(join(profile, name)) }));
  for (const project of projects) {
    await mkdir(project.path);
    await writeFile(join(project.path, "note.txt"), project.name + " folder contents");
  }
  const state = join(profile, "state");
  await mkdir(state);
  await writeFile(join(state, "drafts.json"), JSON.stringify(savedState({
    items: [{ text: "Keep idle draft", project: "Idle", model: "" }], selected: 0, projects,
  })));
  const desktop = await launch();
  const { page } = desktop;
  await page.setViewportSize({ width: 1121, height: 758 });
  const permissions = [];
  const decisions = [];
  await page.routeWebSocket("**/socket", socket => {
    const server = socket.connectToServer();
    socket.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "decide") decisions.push(command);
      server.send(frame);
    });
    server.onMessage(frame => {
      const event = JSON.parse(frame);
      if (event.kind === "turn" && event.event.kind === "permission") permissions.push(event);
      socket.send(frame);
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "Start new chat in Working" }).click();
  await chooseModel(page);
  fixture.requestCommands({ path: "/project/note.txt" });
  const prompt = page.getByRole("textbox", { name: "Message" });
  await prompt.fill("Read the working note");
  await prompt.press("Enter");
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  await approval.getByText("/project/note.txt", { exact: true }).waitFor();
  assert.equal(permissions.length, 1);
  const original = permissions[0];

  const preview = page.getByRole("dialog", { name: "Project preview" });
  const rename = async (name, value) => {
    await page.getByRole("button", { name: "Collapse folder " + name }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename project", exact: true }).click();
    const field = preview.getByRole("textbox", { name: "Project name" });
    await field.fill(value);
    await field.press("Enter");
  };
  const remove = async name => {
    await page.getByRole("button", { name: "Collapse folder " + name }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Remove project" }).click();
    const dialog = page.getByRole("dialog", { name: "Remove " + name + "?" });
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    return dialog;
  };
  await rename("Idle", "Renamed idle");
  await page.getByRole("button", { name: "Collapse folder Renamed idle" }).waitFor();
  const removed = await remove("Renamed idle");
  await removed.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("button", { name: "Collapse folder Renamed idle" }).count(), 0);
  await page.locator("#chats").getByText("Keep idle draft", { exact: true }).waitFor();
  assert.equal(await readFile(join(projects[1].path, "note.txt"), "utf8"), "Idle folder contents");

  await rename("Working", "Unsafe timing");
  await page.getByText(/Finish or stop.*renaming/).waitFor();
  await page.getByRole("button", { name: "Collapse folder Working" }).waitFor();
  const blocked = await remove("Working");
  await blocked.getByText(/Finish or stop.*removing/).waitFor();
  await blocked.getByRole("button", { name: "Cancel" }).click();
  assert.equal(permissions.length, 1);
  assert.equal(decisions.length, 0);
  assert.equal(fixture.exchanges.length, 1);
  await approval.getByText("/project/note.txt", { exact: true }).waitFor();
  await approval.getByRole("button", { name: "Allow once" }).click();
  await page.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  assert.deepEqual(decisions, [{
    kind: "decide", key: original.key, step: original.event.step,
    request: original.event.request, decision: "once",
  }]);
  assert.equal(fixture.exchanges.length, 2);
  assert.match(JSON.stringify(fixture.exchanges[1].messages.at(-1)), /Working folder contents/);
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[1].messages.at(-1)), /Idle folder contents/);
  fixture.finish(" checked");
  await page.locator("article").last().locator(".answer-actions").waitFor();
  assert.equal(await readFile(join(projects[0].path, "note.txt"), "utf8"), "Working folder contents");
  await desktop.close(true);
  const saved = JSON.parse(await readFile(join(state, "drafts.json"), "utf8"));
  assert.deepEqual(saved.projects, [projects[0]]);
  assert.ok(saved.items.some(item => item.text === "Keep idle draft" && !item.project));
});
