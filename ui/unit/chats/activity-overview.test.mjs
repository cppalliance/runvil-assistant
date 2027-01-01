import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { activityRows, filterActivity, readActivity } = await loadSource("chats/activity-overview.ts");
const { turnController } = await loadSource("turns/turn-controller.ts", {
  "./transcript": "./plain-turn.mjs", "./attachment": "./plain-turn.mjs",
});
const { FollowUps } = await loadSource("composer/follow-ups.ts");
function chat(id, unread = false) {
  const classes = new Set(unread ? ["unread"] : []);
  return { id, text: "Draft stays", button: { classList: {
    contains: name => classes.has(name),
    toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
  }, setAttribute() {}, removeAttribute() {} } };
}
function confirmRead(chats) {
  const requests = [];
  readActivity(chats, { captureRead(ids) { requests.push(ids); return { run() {} }; } });
  assert.deepEqual(requests, [chats.map(chat => chat.id)]);
  // Only a later authoritative projection removes the dots.
  for (const chat of chats) chat.button.classList.toggle("unread", false);
}

test("Activity searches titles and filters typed approval/unread state without marking hidden chats read", () => {
  const a = chat("a", true), b = chat("b"), c = chat("c", true);
  a.button.textContent = "Deploy API";
  b.button.textContent = "Deploy UI";
  c.button.textContent = "設計 notes";
  const review = { step: 1, request: 4 };
  const live = [{ chat: a }, { chat: b, review }];
  const rows = activityRows([a, b, c], live, true);
  assert.deepEqual(filterActivity(rows, " DEPLOY ", "all").map(row => row.chat.id), ["b", "a"]);
  assert.deepEqual(filterActivity(rows, "deploy", "approval").map(row => row.chat.id), ["b"]);
  assert.deepEqual(filterActivity(rows, "設計", "unread").map(row => row.chat.id), ["c"]);
  assert.deepEqual(filterActivity(rows, "Needs approval", "all"), []);
  assert.deepEqual(filterActivity(rows, "", "unread").map(row => row.chat.id), ["a", "c"]);
  assert.equal(c.button.classList.contains("unread"), true);
  assert.deepEqual(live[1].review, review);
  readActivity([a, b, c], { captureRead: () => ({ run() {} }) });
  assert.deepEqual(filterActivity(activityRows([a, b, c], live, true), "", "unread").map(row => row.chat.id), ["a", "c"]);
  confirmRead([a, b, c]);
  assert.deepEqual(filterActivity(activityRows([a, b, c], live, true), "", "unread"), []);
  assert.deepEqual(filterActivity(activityRows([a, b, c], live, true), "", "approval").map(row => row.chat.id), ["b"]);
});

test("Unread failures use idle typed outcomes and retain the existing Activity universe", () => {
  const outcomes = ["Failed", "Interrupted", "Stopped", "Incomplete", "Completed", undefined];
  const chats = outcomes.map((outcome, index) => {
    const value = chat(String(index), true);
    value.lastOutcome = outcome;
    value.button.textContent = "Failed interrupted title " + index;
    return value;
  });
  const ids = (live = [], online = true) => filterActivity(activityRows(chats, live, online), "", "failures").map(row => row.chat.id);
  assert.deepEqual(ids(), ["0", "1"]);
  assert.deepEqual(filterActivity(activityRows(chats, [], true), " TITLE 1 ", "failures").map(row => row.chat.id), ["1"]);
  for (const state of [{}, { stopping: "requested" }, { review: { step: 1, request: 1 } }]) {
    for (const online of [true, false]) {
      assert.deepEqual(ids([{ chat: chats[0], ...state }, { chat: chats[1], ...state }], online), []);
    }
  }
  const snapshot = activityRows(chats, [], true);
  chats[0].lastOutcome = "Completed";
  assert.deepEqual(filterActivity(snapshot, "", "failures").map(row => row.chat.id), ["0", "1"], "Outcome belongs to the synchronous row snapshot");
  assert.deepEqual(ids(), ["1"]);
  confirmRead(chats);
  assert.deepEqual(ids(), []);
  assert.deepEqual(activityRows(chats, [], true), [], "All activity is not historical failure discovery");
});

test("Activity filters track new statuses and do not infer approvals from a title or failure text", () => {
  const a = chat("a", true); a.button.textContent = "Needs approval"; a.lastOutcome = "Failed";
  assert.deepEqual(filterActivity(activityRows([a], [], true), "", "approval"), []);
  const live = [{ chat: a, review: { step: 2, request: 1 } }];
  assert.equal(filterActivity(activityRows([a], live, false), "", "approval").length, 1);
  live[0].stopping = "requested";
  assert.deepEqual(filterActivity(activityRows([a], live, true), "", "approval"), []);
  assert.equal(filterActivity(activityRows([a], live, true), "", "unread").length, 1);
});

test("one row per chat keeps running and exact pending reviews independent from unread", () => {
  const a = chat("a", true), b = chat("b"), c = chat("c", true), idle = chat("idle");
  c.lastOutcome = "Failed";
  const review = { step: 3, request: 2 };
  const live = [{ chat: a }, { chat: b, review }];
  assert.deepEqual(activityRows([a, b, c, idle], live, true).map(row => [row.chat.id, row.label, row.unread]), [
    ["b", "Needs approval", false], ["a", "Running", true], ["c", "Failed", true],
  ]);
  confirmRead([a, b, c, idle]);
  assert.deepEqual(activityRows([a, b, c, idle], live, true).map(row => row.chat.id), ["b", "a"]);
  assert.deepEqual(live[1].review, review);
  c.button.classList.toggle("unread", true);
  assert.equal(activityRows([a, b, c], live, true).find(row => row.chat.id === "c").unread, true);
  assert.equal(activityRows([b], [live[1]], false)[0].label, "Reconnecting · Needs approval");
  assert.equal(activityRows([b], [{ ...live[1], stopping: "requested" }], true)[0].label, "Stopping");
});

beforeEach(t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "sessionStorage", previous); else delete globalThis.sessionStorage; });
});

test("replay restores typed review identity without new decisions and failure labels are not parsed", () => {
  const workspace = { online: true, chats: [] };
  const commands = [];
  const controller = turnController(workspace, {
    idle: { submission: () => crypto.randomUUID(), sent() {}, observed() {} },
    queued: { observedInput() {}, observedSteered() {}, submitted() {}, recovered() {}, references: () => [] },
    addChat(draft) {
      const value = { ...chat(draft.id), ...draft, queue: new FollowUps(), history: { record() {} }, body: { append() {} } };
      workspace.chats.push(value);
      return value;
    },
    transmit: command => { commands.push(command); return true; },
    rendered(key) { workspace.chats.find(chat => chat.id === key.thread).button.classList.toggle("unread", true); },
    refresh() {}, prompt: { focus() {} }, shouldFollow: () => false, restorePrompt: () => false, retractRetryDraft() {},
  });
  const key = { thread: "one", id: "turn" };
  const review = { step: 2, request: 7 };
  const input = { ...key, prompt: "Inspect", model: "test", effort: null, project: null, files: [], quotes: [] };
  const restored = controller.resumed({ key, restore: { input, followUp: "Draft", queue: [], steering: null, elapsedMs: 0 },
    resume: { id: key.id, through: 3, steering: null, approval: review, approvalsForTurn: false } });
  const send = event => controller.receive({ kind: "turn", key, event: { ...event, id: key.id } });
  send({ kind: "permission", step: 2, request: 6, automatic: false });
  assert.deepEqual(controller.all[0].review, review);
  send({ kind: "permissionResolved", step: 2, request: 6, approved: true });
  assert.deepEqual(controller.all[0].review, review);
  send({ kind: "permission", ...review, automatic: false });
  const decisions = () => commands.filter(command => command.kind === "decide");
  assert.deepEqual(decisions(), []);
  confirmRead(workspace.chats);
  assert.deepEqual(controller.all[0].review, review);
  send({ kind: "permissionResolved", ...review, approved: false });
  assert.equal(controller.all[0].review, undefined);
  send({ kind: "failed", message: "Stopped" });
  assert.equal(restored.lastOutcome, "Failed");
  assert.equal(activityRows(workspace.chats, controller.all, true)[0].label, "Failed");
  confirmRead(workspace.chats);
  send({ kind: "failed", message: "Stopped" });
  assert.deepEqual(activityRows(workspace.chats, controller.all, true), []);
  assert.equal(restored.text, "Draft");
  assert.deepEqual(decisions(), []);
});
