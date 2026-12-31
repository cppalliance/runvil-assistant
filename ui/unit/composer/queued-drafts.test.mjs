import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { queuedDrafts } = await loadSource("composer/queued-drafts.ts");
const { FollowUps } = await loadSource("composer/follow-ups.ts");
const row = (text = "Waiting", reference = false) => ({ message: { id: crypto.randomUUID(), text, plugins: null }, reference });
const outgoing = text => ({ prompt: text, files: [], quotes: [], plugins: null });
function session(rows = [], states = rows.map(() => "unused")) {
  const chat = { id: crypto.randomUUID(), text: "Newer composer", queue: new FollowUps() };
  const workspace = { online: false, chats: [chat] };
  let settled = false, writable = true, changes = 0;
  const owner = queuedDrafts(workspace, { settled: () => settled, writable: () => writable, changed: () => { changes++; owner.snapshot(); } });
  const saved = [{ thread: chat.id, rows }];
  const recovery = rows.map((row, i) => ({ thread: chat.id, submission: row.message.id, state: states[i] }));
  owner.ready(saved, recovery);
  return { chat, workspace, owner, saved, recovery, get changes() { return changes; },
    settle() { workspace.online = true; settled = true; owner.sync(); },
    pending() { settled = false; }, writable(value) { writable = value; },
  };
}
function snapshot(s) {
  const result = s.owner.snapshot();
  assert.equal(result.kind, "saveable");
  return result.queues;
}

test("waiting rows need complete history and resume explicitly without changing the composer", () => {
  const rows = [row("One"), row("Two")], s = session(rows);
  s.owner.sync();
  assert.equal(s.chat.queue.messages.length, 0);
  s.workspace.online = true;
  s.owner.sync();
  assert.equal(s.chat.queue.messages.length, 0);
  assert.equal(s.owner.canResume(s.chat.id), false);
  assert.deepEqual(snapshot(s), s.saved);
  s.settle();
  assert.deepEqual(s.chat.queue.messages.map(message => message.id), rows.map(row => row.message.id));
  assert.equal(s.chat.queue.paused, "Queue paused");
  assert.equal(s.chat.text, "Newer composer");
  let sends = 0;
  s.chat.queue.advance(s.chat.text, false, () => { sends++; return "sent"; });
  assert.equal(sends, 0);
  assert.equal(s.owner.canResume(s.chat.id), true);
});

test("sent heads remain saved alongside eight waiting messages until exact input", () => {
  const first = row("Sent"), s = session([first]);
  s.settle();
  const message = s.chat.queue.messages[0];
  s.chat.queue.advance(s.chat.text, true, () => { s.owner.submitted(s.chat.id, message); return "sent"; });
  s.pending();
  for (let i = 0; i < 8; i++) assert.ok(s.chat.queue.add(outgoing("Next " + i)));
  s.owner.sync();
  const saved = snapshot(s);
  assert.equal(saved[0].rows.length, 9);
  assert.equal(saved[0].rows[0].message.id, first.message.id);
  assert.equal(saved[0].rows[0].reference, true);
  s.owner.observedInput({ thread: s.chat.id, id: "another" });
  assert.equal(snapshot(s)[0].rows.length, 9);
  s.owner.observedInput({ thread: s.chat.id, id: first.message.id });
  assert.equal(snapshot(s)[0].rows.length, 8);
  s.owner.ready(saved, [{ thread: s.chat.id, submission: first.message.id, state: "used" }]);
  assert.equal(snapshot(s)[0].rows.length, 8, "late Ready never resurrects consumed raw data");
});

test("used and unreadable records stay inert and exact steering text is required", () => {
  const rows = [row("Consumed?"), row("Unknown?")], s = session(rows, ["used", "unavailable"]);
  s.settle();
  assert.equal(s.chat.queue.messages.length, 0);
  assert.equal(s.owner.canResume(s.chat.id), false);
  assert.equal(s.owner.references(s.chat.id).length, 2);
  s.owner.observedSteered(s.chat.id, rows[0].message.id, "Different text");
  assert.equal(snapshot(s)[0].rows.length, 2);
  s.owner.observedSteered(s.chat.id, rows[0].message.id, rows[0].message.text);
  assert.equal(snapshot(s)[0].rows.length, 1);
  s.writable(false);
  assert.equal(s.owner.dismiss(s.chat.id, rows[1].message.id), false);
  s.writable(true);
  assert.equal(s.owner.dismiss(s.chat.id, rows[1].message.id), true);
  assert.deepEqual(snapshot(s), []);
});

test("a conflicting live snapshot preserves references and newer local row edits", () => {
  const rows = [row("Missing from live snapshot"), row("Still waiting")], s = session(rows);
  s.chat.queue.restore([rows[1].message], null);
  s.owner.recovered(s.chat.id);
  s.settle();
  assert.deepEqual(s.chat.queue.messages.map(message => message.id), [rows[1].message.id]);
  assert.equal(s.owner.references(s.chat.id)[0].message.id, rows[0].message.id);
  assert.equal(s.owner.canResume(s.chat.id), false);
  s.chat.queue.remove(s.chat.queue.messages[0]);
  s.owner.sync();
  assert.equal(snapshot(s)[0].rows.length, 1);
  const cold = session(snapshot(s)[0].rows);
  cold.settle();
  assert.equal(cold.chat.queue.messages.length, 0, "live-snapshot conflict survives a later cold restart");
  assert.equal(cold.owner.references(cold.chat.id).length, 1);
});

test("capacity rejection retains every reference and waiting row, then dismissal permits retry", () => {
  const rows = Array.from({ length: 9 }, () => row("Reference", true)), s = session(rows);
  s.settle();
  s.pending();
  for (let i = 0; i < 8; i++) assert.ok(s.chat.queue.add(outgoing("Waiting " + i)));
  s.owner.sync();
  assert.equal(s.owner.snapshot().kind, "unsaved");
  assert.equal(s.owner.references(s.chat.id).length, 9);
  assert.equal(s.chat.queue.messages.length, 8);
  s.settle();
  assert.ok(s.owner.dismiss(s.chat.id, rows[0].message.id));
  assert.equal(snapshot(s)[0].rows.length, 16);
  const before = s.changes;
  s.owner.sync(); s.owner.sync();
  assert.equal(s.changes, before, "reentrant snapshot and unchanged sync converge");
});

test("whole messages with attachments or excerpts never become plain saved rows", () => {
  const s = session();
  s.settle();
  assert.ok(s.chat.queue.add({ ...outgoing("Attachment text"), files: [{}] }));
  assert.ok(s.chat.queue.add({ ...outgoing("Quoted text"), quotes: ["exact excerpt"] }));
  s.owner.sync();
  for (const message of s.chat.queue.messages) s.owner.submitted(s.chat.id, message);
  assert.deepEqual(snapshot(s), []);
});

test("editing keeps the last committed row through snapshot, crash, cancel and save", () => {
  for (const finish of ["crash", "cancel", "unchanged", "changed"]) {
    const original = row("Original text"), s = session([original]);
    s.settle();
    const message = s.chat.queue.messages[0];
    assert.ok(s.chat.queue.beginEdit(message, { ...outgoing("Independent draft"), start: 4, end: 4, direction: "none" }));
    s.chat.text = "Unfinished edit";
    s.owner.sync();
    const saved = snapshot(s);
    assert.deepEqual(saved[0].rows, [original]);
    if (finish === "crash") {
      const cold = session(saved[0].rows);
      cold.settle();
      assert.equal(cold.chat.queue.messages[0].prompt, "Original text");
      assert.equal(cold.chat.queue.messages[0].id, original.message.id);
      continue;
    }
    const restored = s.chat.queue.finishEdit(false, finish === "cancel" ? undefined
      : outgoing(finish === "changed" ? "Committed edit" : "Original text"));
    s.chat.text = restored.prompt;
    s.owner.sync();
    const result = snapshot(s)[0].rows;
    assert.equal(result.length, 1);
    assert.equal(result[0].message.text, finish === "changed" ? "Committed edit" : "Original text");
    assert.equal(result[0].message.id === original.message.id, finish !== "changed");
    assert.equal(s.chat.text, "Independent draft");
  }
});

test("uncertainty remains durable and deletion scrubs a bucket with another change pending", () => {
  const s = session([row()], ["used"]);
  s.settle();
  const cold = session(snapshot(s)[0].rows);
  cold.settle();
  assert.equal(cold.chat.queue.messages.length, 0);
  assert.equal(cold.owner.canResume(cold.chat.id), false);
  s.workspace.online = false;
  s.owner.submitted(s.chat.id, { ...outgoing("Another pending change"), id: crypto.randomUUID() });
  s.owner.forget(s.chat.id);
  assert.deepEqual(snapshot(s), []);
});
