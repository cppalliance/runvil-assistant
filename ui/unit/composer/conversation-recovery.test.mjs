import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { conversationRecovery } = await loadSource("composer/conversation-recovery.ts");
const { FollowUps } = await loadSource("composer/follow-ups.ts");

test("Ready retains unseen idle and queue records before restore can publish Remember, including reconnect", () => {
  const thread = crypto.randomUUID(), idle = { thread, submission: crypto.randomUUID(), text: "Idle unseen" };
  const row = { message: { id: crypto.randomUUID(), text: "Waiting unseen", plugins: null }, reference: false };
  const saved = { thread, rows: [row] }, snapshots = [];
  const workspace = { online: false, chats: [] };
  let settled = false;
  const owner = conversationRecovery(workspace, {
    pending: () => !settled, settled: () => settled, writable: () => true, restoreText: () => false, changed() {},
    restoreDrafts() { snapshots.push({ idle: owner.idle.snapshot(), queue: owner.queued.snapshot() }); },
  });
  const event = { drafts: { idleDrafts: [idle], queuedDrafts: [saved] }, unsaved: false,
    idleDraftRecovery: [{ ...idle, state: "unused" }],
    queuedDraftRecovery: [{ thread, submission: row.message.id, state: "unused" }] };
  owner.ready(event);
  assert.deepEqual(snapshots, [{ idle: [idle], queue: { kind: "saveable", queues: [saved] } }]);
  const chat = { id: thread, text: "", hasTurns: true, queue: new FollowUps(), quotes: [] };
  workspace.chats.push(chat); workspace.online = true; owner.sync();
  assert.equal(chat.queue.messages.length, 0);
  settled = true; owner.sync();
  assert.equal(chat.queue.messages.length, 1);
  assert.equal(chat.queue.paused, "Queue paused");
  owner.observed({ thread, id: row.message.id });
  chat.queue.consume(row.message.id, row.message.text);
  owner.ready(event);
  assert.deepEqual(snapshots.at(-1).queue, { kind: "saveable", queues: [] }, "Later Ready cannot reimport consumed raw records");
  owner.forget(thread);
  assert.deepEqual(owner.idle.snapshot(), []);
  assert.deepEqual(owner.queued.snapshot(), { kind: "saveable", queues: [] });
});
