import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { readStateController } = await loadSource("chats/read-state.ts");
const A = crypto.randomUUID(), B = crypto.randomUUID(), C = crypto.randomUUID();
const entry = (thread, terminal = "one", edit = "first", attention = "result") =>
  ({ kind: "available", thread, revision: { terminal, edit }, attention });
function harness(t, entries = [entry(A), entry(B), entry(C)]) {
  const commands = [];
  const host = { caught: true, visible: true, thread: A, error: undefined, send: true };
  const reads = readStateController({
    transmit(command) { if (!host.send) return false; commands.push(command); return true; },
    caughtUp: () => host.caught, view: () => ({ thread: host.thread, visible: host.visible }),
    historyError: () => host.error, label: id => id === A ? "A" : id === B ? "B" : "C", changed() {},
  });
  const snapshot = states => reads.receive({ kind: "readStates", snapshot: { states } });
  const result = (command, kind, state = entry(command.thread)) => reads.receive({
    kind: "readStateResult", thread: command.thread, request: command.request,
    result: kind === "unavailable" ? { kind, reason: "storage" } : { kind, state },
  });
  reads.ready({ states: entries });
  t.after(() => reads.disconnected());
  return { reads, commands, host, snapshot, result };
}

test("overlapping batch skips pending chat; dismiss and out-of-order results cannot revive notice", t => {
  const { reads, commands, result } = harness(t);
  reads.mark(B, "unread");
  const batch = reads.captureRead([B, C]);
  batch.run(); batch.run();
  assert.equal(commands.length, 2);
  assert.deepEqual(commands.map(c => c.thread), [B, C]);
  reads.dismissNotice();
  result(commands[1], "saved"); result(commands[0], "saved");
  assert.equal(reads.notice, null);
  assert.equal(reads.state(B).pending, false);
});

test("known rejection or unsent command permits a fresh gesture without uncertain blocking", t => {
  const { reads, commands, host, result } = harness(t);
  reads.mark(B, "read"); result(commands[0], "unavailable");
  assert.equal(reads.state(B).unconfirmed, false);
  assert.equal(reads.state(B).disabledReason, null);
  assert.match(reads.notice.message, /Check storage availability/);
  assert.doesNotMatch(reads.notice.message, /Reconnect/);
  reads.mark(B, "read");
  assert.equal(commands.length, 2);
  host.send = false;
  reads.mark(C, "unread");
  assert.equal(reads.state(C).unconfirmed, false);
  assert.match(reads.notice.message, /command was not sent/);
});

test("opening already-read chat is silent, while explicit marking still writes", t => {
  const { reads, commands } = harness(t, [entry(A, "one", "read-edit", "read")]);
  reads.rendered({ thread: A, id: "one" }, "history");
  reads.select(A, "open", () => {});
  assert.equal(commands.length, 0);
  reads.mark(A, "read");
  assert.equal(commands.length, 1);
});

test("older replies resolve their own pending state without replacing newer explicit notice", t => {
  const { reads, commands, result } = harness(t);
  reads.mark(B, "unread"); reads.mark(C, "read");
  result(commands[1], "changed");
  const notice = reads.notice;
  result(commands[0], "saved");
  assert.deepEqual(reads.notice, notice);
  assert.equal(reads.notice.kind, "changed");
});

test("mixed batch priority is saving, then unconfirmed, then changed, then saved", t => {
  const { reads, commands, result } = harness(t);
  reads.captureRead([A, B, C]).run();
  result(commands[0], "unavailable"); result(commands[1], "changed");
  assert.equal(reads.notice.kind, "saving");
  result(commands[2], "saved");
  assert.equal(reads.notice.kind, "unconfirmed");
  assert.match(reads.notice.message, /1 saved, 1 changed or skipped, 1 not confirmed/);
  reads.captureRead([A, B]).run();
  result(commands[3], "saved"); result(commands[4], "changed");
  assert.equal(reads.notice.kind, "changed");
});

test("reconnect reconciles current state only; late old reply cannot clear a later write", t => {
  const { reads, commands, host, result } = harness(t);
  reads.mark(B, "unread"); const old = commands[0];
  reads.disconnected();
  assert.equal(reads.state(B).unconfirmed, true);
  host.caught = false;
  reads.ready({ states: [entry(B, "two", "later", "reminder")] });
  reads.sync();
  assert.equal(reads.state(B).unconfirmed, true);
  host.caught = true; reads.sync();
  assert.equal(reads.state(B).unconfirmed, false);
  assert.equal(reads.notice.kind, "unconfirmed");
  assert.equal(commands.length, 1);
  reads.mark(B, "read");
  result(old, "saved");
  assert.equal(reads.state(B).pending, true);
  assert.equal(reads.notice.kind, "saving");
  assert.equal(commands[1].expected.edit, "later");
});

test("timeout is uncertain, and sync alone neither retries nor reconciles it", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { reads, commands } = harness(t);
  reads.mark(B, "unread");
  t.mock.timers.tick(15_000);
  reads.sync();
  assert.equal(reads.state(B).pending, false);
  assert.equal(reads.state(B).unconfirmed, true);
  assert.equal(reads.notice.kind, "unconfirmed");
  assert.equal(commands.length, 1);
});

test("Files cancels waiting open but cannot cancel a submitted write", t => {
  const { reads, commands, host } = harness(t);
  reads.select(B, "open", () => { host.thread = B; });
  assert.equal(reads.state(B).pending, false);
  host.visible = false; reads.sync();
  reads.rendered({ thread: B, id: "one" }, "history");
  host.visible = true; reads.sync();
  assert.equal(commands.length, 0);
  reads.select(B, "open", () => {});
  assert.equal(commands.length, 1);
  host.visible = false; reads.sync();
  assert.equal(reads.state(B).pending, true);
  assert.equal(reads.notice, null);
});

test("manual cancellation targets only its chat, including a captured batch", t => {
  const { reads, commands, host } = harness(t);
  reads.select(A, "open", () => { host.thread = A; });
  reads.mark(B, "unread");
  reads.captureRead([C]).run();
  reads.rendered({ thread: A, id: "one" }, "history");
  assert.equal(commands.length, 3);
  assert.equal(commands[2].thread, A);
});

test("history and restoration never create intent; live reminder survives later terminals", t => {
  const { reads, commands, host, snapshot } = harness(t, [entry(B, "one", "mark", "reminder")]);
  reads.select(B, "restore", () => { host.thread = B; });
  reads.rendered({ thread: B, id: "one" }, "history");
  snapshot([entry(B, "two", "mark", "reminder")]);
  reads.rendered({ thread: B, id: "two" }, "live");
  assert.equal(commands.length, 0);
  reads.select(B, "open", () => {});
  assert.equal(commands[0].expected.edit, "mark");
});

test("live completion reads exact new terminal once and stale result never changes stream state", t => {
  const { reads, commands, snapshot, result } = harness(t);
  reads.rendered({ thread: A, id: "one" }, "live");
  snapshot([entry(A, "two", "new")]);
  result(commands[0], "saved", entry(A, "one", "saved", "read"));
  assert.equal(reads.state(A).attention, "result");
  reads.rendered({ thread: A, id: "one" }, "live");
  assert.equal(commands.length, 1);
  reads.rendered({ thread: A, id: "two" }, "live");
  assert.equal(commands[1].expected.terminal, "two");
});

test("revision change cancels opening intent and makes old bulk cutoff changed", t => {
  const { reads, commands, snapshot, host } = harness(t);
  reads.select(B, "open", () => { host.thread = B; });
  const batch = reads.captureRead([B]);
  snapshot([entry(B, "one", "new-mark", "reminder")]);
  reads.rendered({ thread: B, id: "one" }, "history"); batch.run();
  assert.equal(commands.length, 0);
  assert.equal(reads.notice.kind, "changed");
});

test("unavailable or omitted entries retain confirmed attention and disable actions", t => {
  const { reads, snapshot } = harness(t);
  snapshot({ states: [] }.states);
  assert.equal(reads.state(B).attention, "result");
  assert.equal(reads.state(B).availability, "unavailable");
  assert.ok(reads.state(B).disabledReason);
  assert.equal(reads.state(crypto.randomUUID()).attention, null);
});
