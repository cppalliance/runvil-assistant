import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chooseModel, session } from "../desktop.mjs";

const options = { skip: process.platform !== "win32", timeout: 60000 };

test("generic consent preserves the question on reload and honors deny and allow once", options, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const permissions = [], decisions = [];
  page.on("websocket", socket => {
    socket.on("framereceived", ({ payload }) => {
      const envelope = JSON.parse(String(payload));
      const event = envelope.kind === "turn" ? envelope.event : envelope;
      if (event.kind === "permission") permissions.push(event);
    });
    socket.on("framesent", ({ payload }) => {
      const command = JSON.parse(String(payload));
      if (command.kind === "decide") decisions.push(command);
    });
  });
  await page.reload();
  await chooseModel(page);
  await page.locator("#source").setInputFiles([
    { name: "denied.txt", mimeType: "text/plain", buffer: Buffer.from("PRIVATE-DENIED\n" + "private filler\n".repeat(6000)) },
    { name: "allowed.txt", mimeType: "text/plain", buffer: Buffer.from("VISIBLE-ALLOWED\n" + "allowed filler\n".repeat(6000)) },
  ]);
  fixture.requestCommands({ path: "/denied.txt", offset: 1, limit: 1 }, { path: "/allowed.txt", offset: 1, limit: 1 });
  await page.locator("#prompt").fill("Review both file requests");
  await page.locator("#send").click();
  const card = page.locator(".approval");
  await card.getByText("/denied.txt", { exact: true }).waitFor();
  await card.getByText("files.read", { exact: true }).waitFor();
  assert.doesNotMatch(JSON.stringify(fixture.exchanges[0].messages), /PRIVATE-DENIED|VISIBLE-ALLOWED/);
  const original = permissions.at(-1);
  assert.ok(original.request > 0);
  assert.ok(original.details.some(([label]) => label === "Access"));
  await page.reload();
  await card.getByText("/denied.txt", { exact: true }).waitFor();
  assert.deepEqual(permissions.at(-1), original);
  await card.getByRole("button", { name: "Deny", exact: true }).click();
  await card.getByText("/allowed.txt", { exact: true }).waitFor();
  await card.getByRole("button", { name: "Allow once", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const replies = fixture.exchanges.at(-1).messages.filter(message => message.role === "tool");
  assert.equal(replies.length, 2);
  assert.doesNotMatch(replies[0].content, /PRIVATE-DENIED/);
  assert.match(replies[1].content, /VISIBLE-ALLOWED/);
  assert.deepEqual(decisions.map(({ step, request, decision }) => [step, request, decision]),
    [[1, original.request, "deny"], [2, permissions.at(-1).request, "once"]]);
  assert.ok(await page.locator("#approval-mode").isHidden());
  fixture.finish(" complete");
  await page.locator(".answer").last().getByText("Hello complete", { exact: true }).waitFor();
  await desktop.close(true);
});

test("disable approvals applies across chats and reload but resets on restart", options, async t => {
  const { fixture, launch, profile } = await session(t);
  let desktop = await launch();
  let page = desktop.page;
  await chooseModel(page);
  fixture.requestCommands({ target_directory: "/" }, { target_directory: "/" });
  await page.locator("#prompt").fill("List the workspace twice");
  await page.locator("#send").click();
  await page.locator(".approval").getByRole("button", { name: "Approval options", exact: true }).click();
  await page.locator(".approval").getByRole("menuitem", { name: "Disable approvals until restart", exact: true }).click();
  await page.locator("#approval-mode").getByText("Approvals disabled", { exact: true }).waitFor();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(fixture.exchanges.at(-1).messages.filter(message => message.role === "tool").length, 2);
  fixture.finish(" complete");
  await page.locator(".answer").last().getByText("Hello complete", { exact: true }).waitFor();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await chooseModel(page);
  fixture.requestCommands({ target_directory: "/" });
  await page.locator("#prompt").fill("List from another chat");
  await page.locator("#send").click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  assert.equal(await page.locator(".approval button:enabled").count(), 0);
  fixture.finish(" second");
  await page.locator(".answer").last().getByText("Hello second", { exact: true }).waitFor();
  await page.reload();
  await page.locator("#approval-mode").getByText("Approvals disabled", { exact: true }).waitFor();
  await desktop.close(true);
  const saved = await readFile(join(profile, "state", "drafts.json"), "utf8");
  assert.doesNotMatch(saved, /approvalsDisabled|disableApprovals/);
  desktop = await launch();
  page = desktop.page;
  await chooseModel(page);
  assert.ok(await page.locator("#approval-mode").isHidden());
  fixture.requestCommands({ target_directory: "/" });
  await page.locator("#prompt").fill("Review again after restart");
  await page.locator("#send").click();
  await page.locator(".approval").getByRole("button", { name: "Deny", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  fixture.finish(" final");
  await page.locator(".answer").last().getByText("Hello final", { exact: true }).waitFor();
  await desktop.close(true);
});
