import assert from "node:assert/strict";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import { test } from "node:test";
import { session, savedState } from "../desktop.mjs";

test("open the current project file from a completed Read without changing the recorded result", {
  skip: process.platform !== "win32", timeout: 45000,
}, async t => {
  const { profile, fixture, launch } = await session(t);
  const project = { name: "Runvil", id: "demo", path: toNamespacedPath(join(profile, "Runvil")) };
  const name = "Release notes for the desktop application [reviewed] (2026).txt";
  const path = "/project/" + name;
  const file = join(project.path, name);
  await mkdir(project.path);
  await writeFile(file, "Recorded line\nUnrequested line\n");
  await writeFile(join(project.path, "skip.txt"), "Not approved");
  await mkdir(join(profile, "state"));
  await writeFile(join(profile, "state", "drafts.json"), JSON.stringify(savedState({
    projects: [project], selected: 0,
    items: [{ project: project.id, model: "openrouter/vendor/fixture", text: "Check the notes" }],
  })));
  const desktop = await launch();
  const { page } = desktop;
  const previews = [], decisions = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(frame => {
      const command = JSON.parse(frame);
      if (command.kind === "previewFile" || command.kind === "listFolder") previews.push(command.path);
      if (command.kind === "decide") decisions.push(command.step);
      server.send(frame);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("prompt")?.value === "Check the notes");
  await page.setViewportSize({ width: 390, height: 720 });
  const prompt = page.locator("#prompt");
  const card = page.getByRole("region", { name: "Permission requested · Read" });
  const log = page.getByRole("log");
  const panel = page.locator("#file-viewer");
  const link = log.getByRole("button", { name: path, exact: true });
  const focused = target => target.evaluate(el => el === document.activeElement);
  await page.locator("#source").setInputFiles({
    name: "copy.txt", mimeType: "text/plain", buffer: Buffer.from("Temporary copy"),
  });
  await page.locator("#selected").getByText("copy.txt", { exact: true }).waitFor();
  fixture.requestCommands({ path: "/project/missing.txt" }, { path: "/project/skip.txt" },
    { path: "/copy.txt" }, { path, offset: 1, limit: 1 });
  await prompt.click();
  await prompt.press("Enter");
  for (const target of ["/project/missing.txt", "/project/skip.txt", "/copy.txt", path]) {
    await card.getByText(target, { exact: true }).waitFor();
    assert.equal(await card.getByRole("link").count(), 0);
    await card.getByRole("button", { name: target === "/project/skip.txt" ? "Deny" : "Allow once" }).click();
  }
  await log.locator(".answer").getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" checked");
  await log.getByText(/^Worked for /).click();
  // STD currently returns missing-file diagnostics as completed output.
  assert.equal(await log.getByText("Completed · Read", { exact: true }).count(), 3);
  await log.getByText("Declined · Read", { exact: true }).waitFor();
  await log.getByText("Read × 2", { exact: true }).click();
  await log.getByText("Completed · Read", { exact: true }).last().click();
  await link.waitFor();
  assert.equal(await log.locator(".history .file-reference").count(), 3);
  assert.equal(await link.getAttribute("title"), path);
  assert.ok(await log.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  if (process.env.ASSISTANT_SCREENSHOT) {
    await page.screenshot({ path: join(process.env.ASSISTANT_SCREENSHOT, "../read-preview.png"), scale: "css" });
  }
  await prompt.fill("Keep this draft");
  await prompt.press("Control+f");
  const find = page.getByRole("textbox", { name: "Find in chat" });
  await find.fill(path);
  assert.equal(await page.locator("#find output").textContent(), "1 / 1 results");
  await find.press("Escape");
  assert.deepEqual(previews, []);

  // Open the current file from the recorded generic permission target.
  await writeFile(file, "New contents on disk");
  await link.click();
  const source = panel.locator("#file-source");
  await source.waitFor();
  assert.equal(await source.textContent(), "New contents on disk");
  assert.deepEqual(previews, ["/project", path]);
  await source.press("Escape");
  assert.ok(await focused(link));
  const result = log.locator(".shell-result").getByText(/Recorded line/);
  await result.waitFor();

  // A failed preview leaves the expanded result readable and focus recoverable.
  await unlink(file);
  await link.press("Enter");
  await panel.getByText("The requested project path is unavailable. Check the path and try again.", { exact: true }).waitFor();
  assert.equal(await source.textContent(), "");
  await page.keyboard.press("Escape");
  assert.ok(await focused(link));
  assert.ok(await result.isVisible());
  await page.setViewportSize({ width: 1121, height: 758 });
  await page.getByRole("button", { name: "Collapse folder Runvil" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove project" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Remove Runvil?" });
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await link.isDisabled());
  assert.ok(await result.isVisible());
  assert.equal(await prompt.inputValue(), "Keep this draft");
  assert.deepEqual(previews, ["/project", path, "/project", path]);
  assert.deepEqual(decisions, [1, 2, 3, 4]);
  assert.equal(fixture.exchanges.length, 2);
  await desktop.close(true);
});
