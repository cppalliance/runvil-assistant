import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { FollowUps } = await loadSource("composer/follow-ups.ts");
const { FollowUpSync, sendTurn } = await loadSource("composer/follow-up-sync.ts");

test("saved references gate Resume and steering but preserve manual send and Stop ownership", () => {
  const queue = new FollowUps();
  queue.add({ prompt: "Waiting", files: [], quotes: [], plugins: null });
  const waiting = queue.messages[0];
  queue.showReferences([{ message: { id: "uncertain", text: "Maybe sent", plugins: null }, reference: true }]);
  let sends = 0;
  queue.advance("Draft", true, () => { sends++; return "sent"; });
  queue.steer(waiting, () => { sends++; return true; });
  assert.equal(sends, 0);
  assert.equal(queue.messages[0], waiting);
  queue.showReferences([]);
  queue.advance("Draft", true, submission => { assert.equal(submission.message.id, waiting.id); sends++; return "sent"; });
  assert.equal(sends, 1);
});

const key = { thread: "chat", id: "turn" };
const message = prompt => ({ prompt, files: [], quotes: [], plugins: null });
test("waiting deletion restores the exact rich row and ordering once, paused without submitting", () => {
  const queue = new FollowUps();
  queue.add(message("First"));
  const rich = { ...message("Rich"), files: [{ name: "keep.txt", payload: { kind: "text", text: "Exact" } }], quotes: ["Selected"], plugins: ["plugin"] };
  queue.add(rich); queue.add(message("Last"));
  const rows = queue.messages, result = queue.deleteWaiting(rows[1]);
  assert.equal(result.removed, true); assert.deepEqual(queue.messages, [rows[0], rows[2]]);
  assert.equal(result.undo.restore(), true); assert.equal(queue.messages, rows);
  assert.equal(queue.messages[1].files, rich.files); assert.equal(queue.messages[1].quotes, rich.quotes);
  assert.equal(queue.paused, "Queue paused");
  assert.equal(result.undo.available(), false); assert.equal(result.undo.restore(), false);
  assert.deepEqual(queue.deleteWaiting({ ...rows[1] }), { removed: false });
});

test("deleting and restoring a second row cannot revive the first deletion's array snapshot", () => {
  const queue = new FollowUps(); queue.add(message("A")); queue.add(message("B")); queue.add(message("C"));
  const a = queue.deleteWaiting(queue.messages[0]).undo;
  const remaining = queue.messages;
  const b = queue.deleteWaiting(queue.messages[0]).undo;
  assert.equal(b.restore(), true); assert.equal(queue.messages, remaining);
  assert.equal(a.restore(), false); assert.deepEqual(queue.messages.map(row => row.prompt), ["B", "C"]);
});

for (const change of ["add", "remove", "move", "clear", "edit", "steer", "references", "reconcile", "restore", "consume", "submit", "advance"]) {
  test(change + " permanently retires waiting deletion Undo", () => {
    const queue = new FollowUps(); queue.add(message("A")); queue.add(message("B")); queue.add(message("C"));
    const removed = queue.messages[0], undo = queue.deleteWaiting(removed).undo;
    if (change === "add") queue.add(message("D"));
    if (change === "remove") queue.remove(queue.messages[0]);
    if (change === "move") queue.move(queue.messages[0], 1);
    if (change === "clear") { queue.pause(false); queue.reviewClear().clear(); }
    if (change === "edit") {
      queue.beginEdit(queue.messages[0], { ...message("Draft"), start: 1, end: 3, direction: "backward" });
      queue.finishEdit(false);
    }
    if (change === "steer") { queue.steer(queue.messages[0], () => true); queue.endTurn(); }
    if (change === "references") {
      queue.showReferences([{ message: { id: "uncertain", text: "Maybe", plugins: null }, reference: true }]);
      queue.showReferences([]);
    }
    if (change === "reconcile") queue.reconcileSteering(null);
    if (change === "restore") queue.restore(queue.snapshot("").queue, null);
    if (change === "consume") queue.consume(removed.id, removed.prompt);
    if (change === "submit") queue.submit(message("Manual"), () => "sent");
    if (change === "advance") queue.advance("Draft", true, () => "sent");
    const rows = queue.messages;
    assert.equal(undo.available(), false); assert.equal(undo.restore(), false); assert.equal(queue.messages, rows);
  });
}

test("failed sends retain Undo while existing other-row deletion remains available without Undo during edits or steering", () => {
  const queue = new FollowUps(); queue.add(message("A")); queue.add(message("B")); queue.add(message("C"));
  const undo = queue.deleteWaiting(queue.messages[0]).undo;
  queue.submit(message("Manual"), () => "unavailable");
  queue.steer(queue.messages[0], () => false);
  assert.equal(undo.available(), true);
  queue.steer(queue.messages[0], () => true);
  const steering = queue.messages[0];
  assert.deepEqual(queue.deleteWaiting(steering), { removed: false });
  assert.deepEqual(queue.deleteWaiting(queue.messages[1]), { removed: true, undo: undefined });
  queue.endTurn();
  queue.beginEdit(steering, { ...message("Draft"), start: 0, end: 1, direction: "none" });
  queue.finishEdit(false);
  queue.restore([{ id: "a", text: "A", plugins: null }, { id: "b", text: "B", plugins: null }], null);
  queue.beginEdit(queue.messages[0], { ...message("Draft"), start: 0, end: 1, direction: "none" });
  assert.deepEqual(queue.deleteWaiting(queue.messages[0]), { removed: true, undo: undefined });
  assert.equal(queue.finishEdit(false).prompt, "Draft");
  assert.deepEqual(queue.messages.map(row => row.prompt), ["A"]);
});

const input = { ...key, model: "test", ...message("Manual") };

test("clear review removes one paused snapshot once without changing its captured contents", () => {
  const queue = new FollowUps();
  assert.equal(queue.reviewClear(), undefined);
  const rich = { ...message("Queued rich message"), files: [{ name: "note.txt", payload: { kind: "text", text: "Exact" } }], quotes: ["Selected"], plugins: ["plugin"] };
  queue.add(rich); queue.add(message("Second"));
  assert.equal(queue.reviewClear(), undefined);
  queue.pause(false);
  const rows = queue.messages, review = queue.reviewClear();
  assert.equal(review.count, 2); assert.equal(review.available(), true);
  assert.equal(queue.messages, rows);
  assert.equal(review.clear(), true);
  assert.deepEqual(queue.messages, []); assert.equal(queue.paused, "");
  assert.equal(review.available(), false); assert.equal(review.clear(), false);
  assert.equal(rows[0].files, rich.files); assert.equal(rows[0].quotes, rich.quotes);
  assert.equal(rows[0].prompt, rich.prompt);
  queue.add(message("Later")); queue.pause(false);
  assert.equal(review.clear(), false); assert.equal(queue.messages.length, 1);
});

test("clear review refuses changed rows, editing, steering, and uncertain saved references", () => {
  for (const change of ["remove", "move", "restore", "edit", "steer", "references"]) {
    const queue = new FollowUps(); queue.add(message("First")); queue.add(message("Second")); queue.pause(false);
    const review = queue.reviewClear();
    if (change === "remove") queue.remove(queue.messages[0]);
    if (change === "move") queue.move(queue.messages[0], 1);
    if (change === "restore") queue.restore([{ id: "fresh", text: "First", plugins: null }], null);
    if (change === "edit") queue.beginEdit(queue.messages[0], { ...message("Draft"), start: 1, end: 3, direction: "backward" });
    if (change === "steer") queue.steer(queue.messages[0], () => true);
    if (change === "references") queue.showReferences([{ message: { id: "unknown", text: "Uncertain", plugins: null }, reference: true }]);
    const rows = queue.messages, references = queue.references, steering = queue.steering;
    assert.equal(review.clear(), false, change); assert.equal(queue.messages, rows);
    assert.equal(queue.references, references); assert.equal(queue.steering, steering);
    if (["edit", "steer", "references"].includes(change)) assert.equal(queue.reviewClear(), undefined);
  }
});

function startWith(transmit) {
  return submission => {
    const { prompt, quotes, files } = submission.message;
    return sendTurn({ ...input, prompt, quotes, files: files.map(file => file.payload) }, submission, transmit);
  };
}

test("manual pause holds waiting messages through completion and failed Resume without changing their contents", () => {
  const queue = new FollowUps();
  queue.add(message("Wait until I am ready"));
  queue.add(message("Then continue"));
  const before = queue.snapshot("Newer draft");
  queue.pause(false);
  queue.endTurn();
  queue.advance("Newer draft", false, () => assert.fail("completion must not dispatch a paused row"));
  assert.deepEqual(queue.snapshot("Newer draft"), before);
  queue.advance("Newer draft", true, () => "unavailable");
  assert.deepEqual(queue.snapshot("Newer draft"), before);
  assert.ok(queue.paused);
  const sent = [];
  queue.advance("Newer draft", true, submission => { sent.push(submission); return "sent"; });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].message.prompt, "Wait until I am ready");
  assert.deepEqual(sent[0].remaining, { text: "Newer draft", queue: before.queue.slice(1) });
  assert.equal(queue.paused, "");
});

test("a paused manual send preserves every row and Resume removes only the selected copy", () => {
  const queue = new FollowUps();
  const sent = [];
  const transmit = command => { sent.push(command); return true; };
  const start = startWith(transmit);
  assert.ok(queue.submit(message("Manual"), start));
  assert.deepEqual(sent.shift(), { kind: "ask", ...input });
  for (const prompt of ["Same", "Same", "Last"]) queue.add(message(prompt));
  const rows = queue.snapshot("").queue;
  queue.pause(true);
  assert.ok(queue.submit(message("Manual"), start));
  assert.deepEqual(sent.shift(), { kind: "askQueued", input, remaining: { text: "", queue: rows } });
  queue.advance("  Draft\n", false, start);
  assert.equal(sent.length, 0);
  queue.advance("  Draft\n", true, start);
  assert.equal(sent[0].input.id, key.id);
  assert.deepEqual(sent[0].remaining, { text: "  Draft\n", queue: rows.slice(1) });
  assert.deepEqual(queue.snapshot("").queue, rows.slice(1));
  queue.advance("", false, () => "unavailable");
  assert.ok(queue.paused);
  assert.deepEqual(queue.snapshot("").queue, rows.slice(1));
});

test("reload keeps only committed plain text and replay never resurrects a consumed edit", () => {
  const queue = new FollowUps();
  queue.add(message("First"));
  queue.add(message("Edit this"));
  queue.add({ ...message("With file"), files: [{}] });
  queue.add({ ...message("With quote"), quotes: ["text"] });
  const original = queue.messages[1];
  const draft = message("Independent");
  queue.steer(original, () => true);
  queue.rejectSteering("stale", "wrong turn");
  assert.equal(queue.beginEdit(original, draft), false);
  queue.reconcileSteering(null);
  assert.ok(queue.beginEdit(original, draft));
  queue.advance("Incomplete edit", false, ({ remaining }) => {
    assert.deepEqual(remaining, { text: draft.prompt, queue: [{ id: original.id, text: original.prompt, plugins: null }] });
    return "sent";
  });
  queue.consume(original.id, original.prompt);
  assert.deepEqual(queue.snapshot("Incomplete edit"), { text: draft.prompt, queue: [] });
  assert.equal(queue.finishEdit(true), draft);
  assert.equal(queue.messages.length, 2);
});

test("removing the neighbor of an edited tail keeps earlier messages first through handoff", () => {
  const queue = new FollowUps();
  for (const text of ["One", "Two", "Drop", "Last"]) queue.add(message(text));
  const [, , drop, last] = queue.messages;
  assert.ok(queue.beginEdit(last, message("Draft")));
  queue.remove(drop);
  queue.advance("Unfinished", false, ({ remaining }) => {
    assert.equal(remaining.text, "Draft");
    assert.deepEqual(remaining.queue.map(row => row.text), ["Two", "Last"]);
    return "sent";
  });
  queue.finishEdit(true);
  assert.deepEqual(queue.messages.map(row => row.prompt), ["Two", "Last"]);
});

test("a new socket reasserts the full snapshot and a failed write leaves it dirty", () => {
  const initial = { text: "", queue: [{ id: "q", text: "Still queued", plugins: null }] };
  const sync = new FollowUpSync(key, initial);
  const frames = [];
  const save = (text, retry = false) => sync.remember({ ...initial, text }, command => {
    frames.push(command);
    return frames.length > 1;
  }, retry);
  save("");
  save("Changed");
  save("Changed");
  save("Changed");
  assert.equal(frames.length, 2);
  assert.equal(frames[0].queue, null);
  sync.disconnected();
  save("Retry copy", true);
  assert.deepEqual(frames[2], { kind: "rememberFollowUp", key, ...initial });
});

test("a large escaped submission pauses before writing and can be edited and retried", () => {
  const queue = new FollowUps();
  const text = "\u0001".repeat(65536);
  const large = { ...message(text), quotes: [text], files: [
    { payload: { kind: "toolFile", name: "full.txt", text: text.repeat(16) } },
    { payload: { kind: "image", data: "data:image/png;base64," + "A".repeat(Math.ceil(4194304 / 3) * 4) } },
  ] };
  const start = startWith(assert.fail);
  queue.add(large);
  for (let i = 0; i < 7; i++) queue.add(message(text));
  const rows = queue.messages;
  queue.advance(text, false, start);
  assert.match(queue.paused, /Shorten/);
  assert.equal(queue.messages, rows);
  assert.equal(queue.submit(large, start), false);
  assert.equal(queue.messages, rows);
  assert.ok(queue.beginEdit(rows[0], message(text)));
  queue.finishEdit(false, message("Shorter"));
  queue.advance(text, true, () => "sent");
  assert.equal(queue.messages.length, 7);
});
