import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseModel, session } from "./desktop.mjs";

// Real turns and controls share this ID; only their chat identities distinguish them.
const shared = "2311db3d-d69b-4b90-9d65-5f28da17d79e";

async function nextTurnId(page) {
  await page.evaluate(id => {
    const original = crypto.randomUUID.bind(crypto);
    crypto.randomUUID = () => {
      crypto.randomUUID = original;
      return id;
    };
  }, shared);
}

test("equal turn ids in active chats keep approvals and Stop isolated", {
  skip: process.platform !== "win32", timeout: 60000,
}, async t => {
  const { fixture, launch } = await session(t);
  const desktop = await launch();
  const { page } = desktop;
  const commands = [], events = [];
  await page.routeWebSocket("**/socket", client => {
    const server = client.connectToServer();
    client.onMessage(message => {
      commands.push(JSON.parse(message));
      server.send(message);
    });
    server.onMessage(message => {
      events.push(JSON.parse(message));
      client.send(message);
    });
  });
  await page.reload();
  await page.waitForFunction(() => document.getElementById("connection")?.textContent === "");
  await page.setViewportSize({ width: 1121, height: 758 });
  const prompt = page.locator("#prompt");
  const approval = page.getByRole("region", { name: "Permission requested · Read" });
  for (const letter of ["A", "B"]) {
    if (letter === "B") await page.getByRole("button", { name: "New chat", exact: true }).click();
    await chooseModel(page);
    await page.locator("#source").setInputFiles({
      name: `${letter}.txt`, mimeType: "text/plain",
      buffer: Buffer.from(`VISIBLE-${letter}\n` + "attachment filler\n".repeat(6000)),
    });
    fixture.requestTools({ name: "Read", args: { path: `/${letter}.txt`, offset: 1, limit: 1 } });
    await prompt.fill(`Review ${letter}`);
    // The draft already owns its distinct chat UUID. Override only the next
    // UUID allocation, the submitted turn, without changing production APIs.
    await nextTurnId(page);
    await page.locator("#send").click();
    await approval.getByText(`/${letter}.txt`, { exact: true }).waitFor();
  }
  const asks = commands.filter(command => command.kind === "ask");
  assert.equal(asks.length, 2);
  assert.equal(asks[0].id, shared);
  assert.equal(asks[1].id, shared);
  assert.notEqual(asks[0].thread, asks[1].thread);
  const keyA = { thread: asks[0].thread, id: shared };
  const keyB = { thread: asks[1].thread, id: shared };
  const permissions = events.filter(event => event.kind === "turn" && event.event.kind === "permission");
  assert.deepEqual(permissions.map(event => event.key), [keyA, keyB]);
  assert.ok(permissions.every(event => event.event.id === shared));
  assert.equal(fixture.exchanges.length, 2, "both chats wait for a real plugin decision");

  const chatA = page.locator("nav .chat").filter({ hasText: "Review A" });
  const chatB = page.locator("nav .chat").filter({ hasText: "Review B" });
  await chatA.click();
  await approval.getByText("/A.txt", { exact: true }).waitFor();
  const staleAllowA = await approval.getByRole("button", { name: "Allow once", exact: true }).elementHandle();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.deepEqual(commands.filter(command => command.kind === "stop").map(command => command.key), [keyA]);
  assert.ok(events.some(event => event.kind === "turn" && event.key.thread === keyA.thread && event.event.kind === "stopped"));
  assert.equal(events.filter(event => event.kind === "turn" && event.key.thread === keyB.thread &&
    ["permissionResolved", "stopped", "failed", "answer"].includes(event.event.kind)).length, 0);

  await chatB.click();
  await approval.getByText("/B.txt", { exact: true }).waitFor();
  assert.ok(await approval.getByRole("button", { name: "Allow once", exact: true }).isEnabled());
  // A detached control carrying the same turn ID must not act on the other chat.
  await staleAllowA.evaluate(button => button.click());
  await staleAllowA.dispose();
  assert.equal(commands.filter(command => command.kind === "decide").length, 0);
  assert.equal(fixture.exchanges.length, 2);
  await approval.getByRole("button", { name: "Allow once", exact: true }).click();
  await page.locator(".answer").last().getByText("Hello", { exact: true }).waitFor();
  const decisions = commands.filter(command => command.kind === "decide");
  assert.equal(decisions.length, 1);
  assert.deepEqual(decisions[0].key, keyB);
  assert.equal(decisions[0].decision, "once");
  assert.equal(decisions[0].step, permissions[1].event.step);
  assert.equal(decisions[0].request, permissions[1].event.request);
  assert.equal(fixture.exchanges.length, 3);
  const tools = fixture.exchanges.at(-1).messages.filter(message => message.role === "tool");
  assert.equal(tools.length, 1);
  assert.match(tools[0].content, /VISIBLE-B/);
  assert.doesNotMatch(tools[0].content, /VISIBLE-A/);
  fixture.finish(" B completed");
  await page.locator(".answer").last().getByText("Hello B completed", { exact: true }).waitFor();
  const answer = events.find(event => event.kind === "turn" && event.event.kind === "answer");
  assert.deepEqual(answer.key, keyB);
  assert.equal(answer.event.id, shared);
  await chatA.click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  assert.equal(commands.filter(command => command.kind === "ask").length, 2);
  await desktop.close(true);
});
