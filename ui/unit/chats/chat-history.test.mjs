import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { chatHistory } = await loadSource("chats/chat-history.ts", {
  "./pending-turn": "./history-view.mjs", "./attachment": "./history-view.mjs",
});
const input = { thread: crypto.randomUUID(), id: crypto.randomUUID(), project: null, prompt: "Original",
  model: "original/model", effort: null, maxTokens: null, maxToolCalls: null, mcp: null, instructions: null, files: [], quotes: [], plugins: null };

function open(existing) {
  const workspace = { chats: existing ? [existing] : [], active: existing };
  const selected = [], observed = [], steered = [];
  const history = chatHistory(workspace, draft => {
    const chat = { ...draft, rendered: [], history: { record() {} }, queue: { untouched: true } };
    workspace.chats.push(chat);
    return chat;
  }, chat => selected.push(chat), key => observed.push(key), (...args) => steered.push(args));
  return { workspace, selected, observed, steered, history };
}

test("typed terminal history restores attention but cannot replace a newer live outcome", () => {
  const s = open();
  const append = kind => {
    const id = crypto.randomUUID();
    s.history.append({ input: { ...input, id }, elapsedMs: 10,
      events: [{ kind, id, message: "Not an outcome label" }] });
  };
  append("failed");
  const chat = s.workspace.chats[0];
  assert.equal(chat.lastOutcome, "Failed");
  append("stopped");
  assert.equal(chat.lastOutcome, "Stopped");
  chat.hasTurns = true;
  chat.body = { lastElementChild: { live: true } };
  chat.lastOutcome = "Completed";
  append("failed");
  assert.equal(chat.lastOutcome, "Completed");
  append("answer");
  assert.equal(chat.lastOutcome, "Completed");
});

test("cold tool history never recreates approval callbacks or queues and repeated frames are inert", () => {
  const { workspace, selected, observed, history } = open();
  const turn = { input, elapsedMs: 30, events: [
    { kind: "toolStarted", id: input.id, step: 1, name: "Unfamiliar" },
    { kind: "permission", id: input.id, step: 1, request: 1, action: "Publish", target: "item", details: [], automatic: false },
    { kind: "approvalsForTurn", id: input.id, step: 1, request: 1 },
    { kind: "stopped", id: input.id },
  ] };
  history.append(turn);
  history.append(turn); // A connection may fail before HistoryComplete.
  history.finish();
  assert.deepEqual(observed, [{ thread: input.thread, id: input.id }], "only exact public input confirms a saved submission");
  assert.equal(history.complete, true);
  assert.equal(workspace.chats.length, 1);
  const chat = workspace.chats[0];
  assert.equal(chat.text, "");
  assert.deepEqual(chat.queue, { untouched: true });
  assert.equal(chat.rendered.length, 1);
  assert.deepEqual(chat.rendered[0].calls.map(call => [call[0], call.at(-1)]), [
    ["toolStarted", false], ["permission", undefined], ["approvalsForTurn", false], ["end", "Stopped"], ["finish", "Stopped"],
  ]);
  assert.deepEqual(selected, []);
});

test("cold answers preserve a selected draft's model, queued work, and focus", () => {
  const existing = { id: input.thread, text: "New draft", model: "new/model", rendered: [],
    history: { record() {} }, queue: { untouched: true } };
  const { history, workspace, selected, observed } = open(existing);
  for (const id of [input.id, crypto.randomUUID()]) history.append({ input: { ...input, id }, elapsedMs: 30,
    events: [{ kind: "answer", id, text: id, partial: false, elapsedMs: 30, tokens: null, window: null }] });
  history.finish();
  assert.equal(workspace.chats.length, 1);
  assert.equal(existing.text, "New draft");
  assert.equal(existing.model, "new/model");
  assert.deepEqual(existing.queue, { untouched: true });
  assert.equal(workspace.active, existing);
  assert.deepEqual(existing.rendered.map(turn => turn.calls[0]), [
    ["answer", input.id, false], ["answer", existing.rendered[1].input.id, false],
  ]);
  assert.deepEqual(observed, existing.rendered.map(turn => ({ thread: input.thread, id: turn.input.id })));
  assert.deepEqual(selected, []);
});

test("cold answer rendering has no selected-chat argument and cannot acknowledge a background conversation", () => {
  const existing = { id: input.thread, text: "Keep draft", model: "chosen/model", rendered: [],
    history: { record() {} }, queue: { untouched: true } };
  const s = open(existing), other = { id: "other", text: "Focused draft" };
  s.workspace.active = other;
  s.history.append({ input, elapsedMs: 30, events: [{ kind: "answer", id: input.id, text: "Saved answer", partial: false }] });
  assert.deepEqual(existing.rendered[0].calls[0], ["answer", "Saved answer", false]);
  assert.equal(s.workspace.active, other); assert.equal(other.text, "Focused draft");
  assert.equal(existing.text, "Keep draft"); assert.equal(existing.model, "chosen/model");
  assert.deepEqual(existing.queue, { untouched: true }); assert.deepEqual(s.selected, []);
  assert.deepEqual(s.observed, [{ thread: input.thread, id: input.id }]);
});

test("a cold chat uses its last historical model and effort until the user changes the choice", () => {
  const { history, workspace } = open();
  const append = (model, effort) => {
    const id = crypto.randomUUID();
    history.append({ input: { ...input, id, model, effort }, elapsedMs: 10,
      events: [{ kind: "stopped", id }] });
  };
  append("first/model", null);
  append("last/model", "high");
  const chat = workspace.chats[0];
  assert.equal(chat.model, "last/model");
  assert.equal(chat.effort, "high");
  chat.model = "user/model";
  chat.effort = "low";
  append("later/model", "medium");
  append("last/model", "high");
  assert.equal(chat.model, "user/model");
  assert.equal(chat.effort, "low");
});

test("history failure stays visible and blocks completion until a successful reload", () => {
  const { history } = open();
  history.fail("Saved conversation could not be read.");
  assert.equal(history.error, "Saved conversation could not be read.");
  assert.equal(history.complete, false);
  history.finish();
  assert.equal(history.error, undefined);
  assert.equal(history.complete, true);
});

test("retry retains partial history and newer composer choices without repeating observed inputs", () => {
  const s = open();
  const first = { input, elapsedMs: 30, events: [{ kind: "stopped", id: input.id }] };
  s.history.append(first);
  const chat = s.workspace.chats[0];
  const rendered = chat.rendered[0];
  s.workspace.active = chat;
  chat.text = "Typed after partial history loaded";
  chat.model = "new/model";
  chat.effort = "low";
  chat.plugins = ["new-plugin"];
  s.history.fail("Could not read the saved conversation.");
  assert.equal(s.history.complete, false);
  assert.equal(chat.rendered[0], rendered);

  s.history.append(first);
  const next = { ...input, id: crypto.randomUUID() };
  s.history.append({ input: next, elapsedMs: 30, events: [{ kind: "stopped", id: next.id }] });
  assert.equal(s.history.complete, false, "partial retry must not release history gates");
  s.history.finish();
  assert.equal(s.history.complete, true);
  assert.equal(s.history.error, undefined);
  assert.equal(chat.rendered.length, 2);
  assert.equal(chat.rendered[0], rendered, "keep the existing rendered turn");
  assert.equal(chat.text, "Typed after partial history loaded");
  assert.equal(chat.model, "new/model");
  assert.equal(chat.effort, "low");
  assert.deepEqual(chat.plugins, ["new-plugin"]);
  assert.deepEqual(chat.queue, { untouched: true });
  assert.deepEqual(s.selected, []);
  assert.deepEqual(s.observed, [input, next].map(({ thread, id }) => ({ thread, id })));
});

test("cold steering reports exact durable identity and text once before history becomes resumable", () => {
  const s = open(), request = crypto.randomUUID();
  const turn = { input, elapsedMs: 0, events: [{ kind: "steered", id: input.id, request, text: "Exact correction" }, { kind: "stopped", id: input.id }] };
  s.history.append(turn);
  s.history.append(turn);
  assert.deepEqual(s.steered, [[input.thread, request, "Exact correction"]]);
  assert.equal(s.history.complete, false);
  s.history.fail("History unavailable");
  assert.equal(s.history.complete, false);
});

test("cold history restores the last plugin choice without erasing edits or unavailable names", () => {
  const { history, workspace } = open();
  const append = plugins => {
    const id = crypto.randomUUID();
    history.append({ input: { ...input, id, plugins }, elapsedMs: 10, events: [{ kind: "stopped", id }] });
  };
  append(null);
  append([]);
  const chat = workspace.chats[0];
  assert.deepEqual(chat.plugins, []);
  append(["not-installed-now"]);
  assert.deepEqual(chat.plugins, ["not-installed-now"]);
  chat.plugins = ["new-choice"];
  append(null);
  append([]);
  assert.deepEqual(chat.plugins, ["new-choice"]);
});

test("history restores the last submitted cap and preserves a cap-only edit during streaming history", () => {
  const { history, workspace } = open();
  const append = maxTokens => {
    const id = crypto.randomUUID();
    history.append({ input: { ...input, id, maxTokens }, elapsedMs: 10, events: [{ kind: "stopped", id }] });
  };
  append(null);
  const chat = workspace.chats[0];
  assert.equal(chat.maxTokens, null);
  append(1024);
  assert.equal(chat.maxTokens, 1024);
  chat.maxTokens = 2048;
  append(4096);
  append(null);
  assert.equal(chat.maxTokens, 2048);
  assert.equal(chat.model, input.model);
  assert.equal(chat.effort, input.effort);
});

test("history restores the last submitted tool cap and preserves a tool-cap-only edit during streaming history", () => {
  const { history, workspace } = open();
  const append = maxToolCalls => {
    const id = crypto.randomUUID();
    history.append({ input: { ...input, id, maxToolCalls }, elapsedMs: 10, events: [{ kind: "stopped", id }] });
  };
  append(null);
  const chat = workspace.chats[0];
  assert.equal(chat.maxToolCalls, null);
  append(4);
  assert.equal(chat.maxToolCalls, 4);
  chat.maxToolCalls = 2;
  append(8);
  append(null);
  assert.equal(chat.maxToolCalls, 2);
  assert.equal(chat.model, input.model);
  assert.equal(chat.effort, input.effort);
});
