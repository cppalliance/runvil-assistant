import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { chooseModel, session } from "./desktop.mjs";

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
  await writeFile(file, JSON.stringify({ items, selected: 0, projects }));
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
  await trigger.hover();
  await label("Original").click();
  assert.deepEqual(await input.evaluate(node => [node.selectionStart, node.selectionEnd]), [0, 8]);
  await input.fill("Cancel me");
  await input.press("Escape");
  await label("Original").waitFor();
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "hidden" });
  assert.equal(sent.length, 0);
  await trigger.press("ArrowRight");
  await page.keyboard.press("Enter");
  await input.fill(" Other ");
  await input.press("Enter");
  await page.getByText(/Failed to rename project/).waitFor();
  await renamed("Original");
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
