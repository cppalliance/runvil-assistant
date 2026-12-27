import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./load-source.mjs";

const { composerActions } = await loadSource("composer-actions.ts");
const { draftSnapshot } = await loadSource("draft-storage.ts");

function draft(id, text) {
  return { id, text, model: "model", project: null, pinned: false, title: null, effort: null };
}
function chat(id, text) {
  return { ...draft(id, text), hasTurns: false, queue: { editing: false, paused: "" }, quotes: [] };
}

test("draft persistence follows chat state and omits all private or already-sent input", () => {
  const first = chat("a", "One");
  const sent = { ...chat("b", "Never persist"), hasTurns: true };
  const empty = chat("c", "\t\u0085");
  const selected = { ...chat("d", "  Keep\n"), mcp: "local", selection: { files: ["private"] },
    instructions: { path: "private" }, quotes: ["private"] };
  const state = { chats: [first, sent, empty, selected], active: selected };
  const appearance = { pinnedProjects: ["project"], light: false, hidePinned: false, hideProjects: true };
  const snapshot = draftSnapshot(state, appearance);
  assert.deepEqual(snapshot, { items: [draft("a", "One"), draft("d", "  Keep\n")], appearance, selected: 1 });
  state.active = sent;
  assert.equal(draftSnapshot(state, appearance).selected, null);
});

test("every route to Send, Queue, and Stop uses the current thread and approval", () => {
  const active = chat("a", "New text");
  const state = { active, online: true };
  const pending = { chat: active, view: { activity: {} } };
  const actions = () => composerActions(state, pending, false, "", "unavailable");
  assert.equal(actions().send, "stop");
  assert.equal(actions().queue, "add");
  assert.ok(actions().escapeStops);
  pending.view.activity.approval = {};
  assert.equal(actions().escapeStops, false);
  assert.equal(actions().send, "stop");
  active.text = "\u0085";
  assert.equal(actions().queue, "hidden");
  active.text = "More";
  pending.stopping = "requested";
  assert.equal(actions().send, "disabled");
  assert.equal(actions().queue, "hidden");
  state.active = chat("b", "Other chat");
  assert.equal(actions().running, false);
  assert.equal(actions().send, "disabled");
  assert.equal(actions().canShare, false);
  assert.equal(actions().canChoose, true);
});

test("a queued edit remains editable offline, but uncertain deletion locks every input", () => {
  const active = chat("a", "Edit");
  const state = { active, online: false };
  const actions = (deleting = false) => composerActions(state, undefined, deleting, "", "");
  active.queue.editing = true;
  assert.equal(actions().queue, "save");
  assert.equal(actions().send, "hidden");
  assert.equal(actions(true).queue, "disabled");
  active.queue.editing = false;
  state.online = true;
  for (const key of ["writable", "canShare", "canChoose", "canAttach", "canEdit", "canResume"]) {
    assert.equal(actions(true)[key], false, key);
    assert.equal(actions()[key], true, key);
  }
  assert.equal(actions(true).send, "disabled");
  assert.equal(actions().send, "send");
  active.model = "";
  assert.equal(actions().send, "choose");
  active.selection = { kind: "reading" };
  assert.equal(actions().send, "disabled");
  assert.equal(actions().canAttach, false);
});
