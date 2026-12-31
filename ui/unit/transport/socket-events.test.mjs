import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { message } = await loadSource("transport/socket-events.ts");
const key = { thread: crypto.randomUUID(), id: crypto.randomUUID() };
const answer = { kind: "answer", id: key.id, text: "Retained", partial: true,
  incompleteReason: null, elapsedMs: 17, tokens: null, window: null };
const frame = event => ({ kind: "turn", key, event });

test("turn scope requires a committed exact marker and explicit authoritative resume boolean", () => {
  const marker = { kind: "approvalsForTurn", id: key.id, step: 1, request: 2 };
  assert.deepEqual(message.parse(frame(marker)).event, marker);
  for (const invalid of [{ step: 0 }, { request: 0 }, { request: undefined }, { id: undefined }]) {
    assert.equal(message.safeParse(frame({ ...marker, ...invalid })).success, false);
  }
  const resumed = { kind: "resumed", key, restore: null,
    resume: { id: key.id, approval: null, approvalsForTurn: false, steering: null, through: 4 } };
  for (const value of [false, true]) {
    assert.equal(message.parse({ ...resumed, resume: { ...resumed.resume, approvalsForTurn: value } }).resume.approvalsForTurn, value);
  }
  for (const value of [undefined, null, "true", 1]) {
    assert.equal(message.safeParse({ ...resumed, resume: { ...resumed.resume, approvalsForTurn: value } }).success, false);
  }
});

test("Ready validates every taskbar attention choice and rejects absent or unknown wire values", () => {
  const ready = { kind: "ready", readStates: { states: [] }, active: [], archivedThreads: [],
    idleDraftRecovery: [], queuedDraftRecovery: [], projects: [], unsaved: false, approvalsDisabled: false,
    providers: [], models: {}, plugins: [],
    drafts: { chatSettings: [], idleDrafts: [], queuedDrafts: [], items: [], selected: null,
      appearance: { theme: "dark", sendKey: "enter", hidePinned: false, hideProjects: false, pinnedProjects: [] } } };
  for (const taskbarAttention of ["all", "approvals", "off"]) {
    ready.drafts.appearance.taskbarAttention = taskbarAttention;
    assert.equal(message.parse(ready).drafts.appearance.taskbarAttention, taskbarAttention);
  }
  for (const invalid of [undefined, null, true, "completion", "", 1]) {
    ready.drafts.appearance.taskbarAttention = invalid;
    assert.equal(message.safeParse(ready).success, false);
  }
});

test("read-state decoder validates snapshots, request identity and typed failure", () => {
  const state = { thread: key.thread, revision: { terminal: key.id, edit: "opaque" }, attention: "reminder" };
  const snapshot = states => ({ kind: "readStates", snapshot: { states } });
  assert.equal(message.safeParse(snapshot([{ kind: "available", ...state }])).success, true);
  assert.equal(message.safeParse(snapshot([{ kind: "unavailable", thread: key.thread }])).success, true);
  assert.equal(message.safeParse(snapshot([{ kind: "available", ...state }, { kind: "available", ...state }])).success, false);
  assert.equal(message.safeParse(snapshot([{ kind: "available", ...state, attention: "unknown" }])).success, false);
  for (const thread of [key.thread.replaceAll("-", ""), "memory-thread"]) {
    assert.equal(message.parse(snapshot([{ kind: "available", ...state, thread }])).snapshot.states[0].thread, thread);
  }
  for (const thread of ["", "x".repeat(65)]) {
    assert.equal(message.safeParse(snapshot([{ kind: "available", ...state, thread }])).success, false);
  }
  const result = { kind: "readStateResult", request: crypto.randomUUID(), thread: key.thread, result: { kind: "saved", state } };
  assert.equal(message.safeParse(result).success, true);
  assert.equal(message.safeParse({ ...result, thread: crypto.randomUUID() }).success, false);
  assert.equal(message.safeParse({ ...result, request: "not-request-id" }).success, false);
  for (const reason of ["missing", "history", "storage", "busy"]) {
    assert.equal(message.safeParse({ ...result, result: { kind: "unavailable", reason } }).success, true);
  }
  assert.equal(message.safeParse({ ...result, result: { kind: "unavailable", reason: "internal-path" } }).success, false);
});

test("answer validation accepts only recognized reasons consistent with finality", () => {
  for (const partial of [false, true]) {
    for (const incompleteReason of [null, "tokenLimit", "contentFilter"]) {
      const event = { ...answer, partial, incompleteReason };
      assert.equal(message.safeParse(frame(event)).success, partial || incompleteReason === null);
    }
  }
  for (const incompleteReason of ["length", "private-provider-label", "", 3]) {
    assert.equal(message.safeParse(frame({ ...answer, incompleteReason })).success, false);
  }
  assert.equal(message.parse(frame({ ...answer, incompleteReason: undefined })).event.incompleteReason, null);
});

test("historical answers use the same reason and finality validation", () => {
  const input = { ...key, prompt: "First", model: "fixture/model",
    effort: null, maxTokens: null, project: null, mcp: null, plugins: null, quotes: [], files: [], instructions: null };
  const history = event => ({ kind: "history", turn: { input, events: [event], elapsedMs: 17 } });
  assert.equal(message.safeParse(history(answer)).success, true);
  assert.equal(message.parse(history({ ...answer, incompleteReason: undefined })).turn.events[0].incompleteReason, null);
  assert.equal(message.safeParse(history({ ...answer, incompleteReason: "contentFilter" })).success, true);
  assert.equal(message.safeParse(history({ ...answer, partial: false, incompleteReason: "tokenLimit" })).success, false);
  assert.equal(message.safeParse(history({ ...answer, incompleteReason: "unknown" })).success, false);
});


test("saved draft tool limits accept Default and bounds, reject invalid values and default omission", () => {
  const draft = { id: crypto.randomUUID(), project: null, pinned: false, text: "Unsent", model: "model",
    title: null, effort: null, maxTokens: 1024, plugins: null };
  const ready = { kind: "ready", readStates: { states: [] }, active: [], archivedThreads: [],
    idleDraftRecovery: [], queuedDraftRecovery: [], projects: [], unsaved: false, approvalsDisabled: false,
    providers: [], models: {}, plugins: [], drafts: { chatSettings: [], idleDrafts: [], queuedDrafts: [], selected: 0,
      appearance: { theme: "dark", sendKey: "enter", taskbarAttention: "all", hidePinned: false, hideProjects: false, pinnedProjects: [] },
      items: [draft] } };
  const decode = value => message.safeParse({ ...ready, drafts: { ...ready.drafts,
    items: [{ ...draft, maxToolCalls: value }] } });
  for (const value of [null, 1, 4, 64]) {
    const saved = decode(value).data.drafts.items[0];
    assert.equal(saved.maxToolCalls, value); assert.equal(saved.maxTokens, 1024);
  }
  assert.equal(decode(undefined).data.drafts.items[0].maxToolCalls, null);
  for (const value of [0, -1, 1.5, 65, "4"]) assert.equal(decode(value).success, false);
});
