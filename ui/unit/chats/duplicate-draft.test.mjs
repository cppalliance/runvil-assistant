import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { duplicateDrafts } = await loadSource("chats/duplicate-draft.ts");
const { newChat } = await loadSource("chats/chat.ts");
const { draftSnapshot } = await loadSource("chats/draft-storage.ts");

beforeEach(t => {
  globalThis.document = { createElement: () => ({ textContent: "" }) };
  t.after(() => { delete globalThis.document; });
});

function chat(overrides = {}) {
  return newChat({ id: crypto.randomUUID(), text: "Draft", model: "provider/model", effort: "high", maxTokens: 1024, maxToolCalls: 4,
    project: "project", plugins: ["files", "terminal"], title: "Named source", pinned: true, ...overrides });
}

function fixture(source = chat()) {
  const workspace = { active: source, chats: [source], online: true, project: source.project };
  const calls = []; let available = true;
  const action = duplicateDrafts(workspace, {
    available: () => available,
    add(draft) { calls.push("add"); const copy = newChat(draft); workspace.chats.push(copy); return copy; },
    select(copy) { calls.push("select"); workspace.active = copy; },
    created() { calls.push("created"); },
  });
  return { source, workspace, calls, action, block() { available = false; } };
}

test("duplicates the activation-time rich snapshot with fresh chat state and independent mutable values", () => {
  const f = fixture(), source = f.source;
  source.selection = { kind: "ready", files: [
    { name: "first.png", size: 3, payload: { kind: "image", data: "data:image/png;base64,YWJj" } },
    { name: "second.png", size: 3, payload: { kind: "image", data: "data:image/png;base64,ZGVm" } },
    { name: "large.txt", size: 70000, payload: { kind: "toolFile", name: "large.txt", text: "Loaded bytes" } },
  ] };
  source.quotes = ["Exact quote", "Next quote"];
  source.instructions = { path: "/project/AGENTS.md", text: "Reviewed snapshot" };
  source.mcp = "staged-server";
  source.richPreview = true; source.scroll = 45; source.lastOutcome = "Completed";
  source.usage = { model: source.model, tokens: 10, window: 100 };
  const action = f.action();
  source.text = "  Edited after opening\n\tExact text  ";
  source.maxTokens = 2048;
  source.maxToolCalls = 2;
  source.chatInstructions = "Keep this draft's guidance";
  source.selection.files[2].payload.text = "Latest loaded bytes";
  assert.equal(f.action(), action);
  action.run();
  const copy = f.workspace.active;
  assert.notEqual(copy, source); assert.notEqual(copy.id, source.id);
  for (const field of ["text", "model", "effort", "maxTokens", "maxToolCalls", "chatInstructions", "project", "plugins", "selection", "quotes", "instructions", "mcp"]) {
    assert.deepEqual(copy[field], source[field], field);
  }
  assert.equal(copy.title, null); assert.equal(copy.pinned, false); assert.equal(copy.hasTurns, false);
  assert.notEqual(copy.body, source.body); assert.notEqual(copy.queue, source.queue); assert.notEqual(copy.history, source.history);
  assert.deepEqual(copy.queue.messages, []); assert.equal(copy.queue.editing, false);
  for (const field of ["richPreview", "usage", "lastOutcome"]) assert.equal(copy[field], undefined, field);
  assert.equal(copy.scroll, null);
  assert.deepEqual(f.calls, ["add", "select", "created"]);
  copy.selection.files[0].payload.data = "changed";
  copy.selection.files[2].payload.kind = "text";
  copy.selection.files.reverse(); copy.selection.files.pop();
  copy.quotes.push("Only copy"); copy.plugins.push("new"); copy.instructions.text = "Only copy";
  copy.model = "other/model"; copy.text = "Only copy";
  copy.maxTokens = 4096;
  copy.maxToolCalls = 8;
  copy.chatInstructions = null;
  assert.equal(source.chatInstructions, "Keep this draft's guidance");
  assert.equal(source.maxToolCalls, 2);
  assert.equal(source.maxTokens, 2048);
  assert.equal(source.selection.files[0].payload.data, "data:image/png;base64,YWJj");
  assert.equal(source.selection.files[2].payload.kind, "toolFile");
  assert.deepEqual(source.quotes, ["Exact quote", "Next quote"]);
  assert.deepEqual(source.plugins, ["files", "terminal"]);
  assert.equal(source.instructions.text, "Reviewed snapshot");
  assert.equal(source.text, "  Edited after opening\n\tExact text  ");
});

test("an unchanged callback can create only once; a later separate invocation can duplicate again", () => {
  const f = fixture(), action = f.action();
  action.run(); action.run();
  assert.equal(f.workspace.chats.length, 2);
  f.workspace.active = f.source;
  action.run(); assert.equal(f.workspace.chats.length, 2);
  const next = f.action(); assert.notEqual(next.id, action.id);
  next.run(); assert.equal(f.workspace.chats.length, 3);
});

test("stale source identity never redirects to a replacement or another current chat", () => {
  for (const change of [
    f => { f.workspace.active = chat(); f.workspace.chats.push(f.workspace.active); },
    f => { f.workspace.chats.splice(0, 1); },
    f => { const replacement = chat({ id: f.source.id }); f.workspace.active = replacement; f.workspace.chats[0] = replacement; },
  ]) {
    const f = fixture(), action = f.action(); change(f);
    const before = [...f.workspace.chats], active = f.workspace.active;
    action.run(); assert.deepEqual(f.workspace.chats, before); assert.equal(f.workspace.active, active);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture(), old = f.action();
  f.workspace.active = chat(); f.workspace.chats.push(f.workspace.active); f.action();
  f.workspace.active = f.source; old.run(); assert.deepEqual(f.calls, []);
});

test("all readiness checks happen again before registration and unavailable work never runs later", () => {
  const cases = [
    f => { f.workspace.online = false; }, f => f.block(),
    f => { f.source.hasTurns = true; },
    f => { f.source.selection = { kind: "reading", files: [] }; },
    f => { f.source.selection = { kind: "failed", files: [], message: "Failed read" }; },
    f => { f.source.queue.add({ prompt: "Queued", files: [], quotes: [], plugins: null }); },
    f => {
      f.source.queue.add({ prompt: "Queued", files: [], quotes: [], plugins: null });
      f.source.queue.beginEdit(f.source.queue.messages[0], {
        prompt: "Held draft", files: [], quotes: [], plugins: null, start: 0, end: 0, direction: "none",
      });
      assert.equal(f.source.queue.messages.length, 0);
    },
    f => { f.source.queue.showReferences([{ id: "old", text: "Uncertain", plugins: null }]); },
    f => { f.source.text = " \n\t\u0085"; },
  ];
  for (const change of cases) {
    const f = fixture(), action = f.action(); change(f);
    assert.equal(f.action(), undefined); action.run();
    assert.deepEqual(f.calls, []); assert.equal(f.workspace.chats.length, 1); assert.equal(f.workspace.active, f.source);
  }
  const f = fixture(); f.source.selection = { kind: "reading", files: [] };
  assert.equal(f.action(), undefined);
  f.source.selection = { kind: "ready", files: [] };
  assert.equal(f.workspace.chats.length, 1); f.action().run(); assert.equal(f.workspace.chats.length, 2);
});

test("attachments and quotes count as input while configuration alone does not", () => {
  const f = fixture(chat({ text: "" }));
  f.source.instructions = { path: "/project/AGENTS.md", text: "Instructions" }; f.source.mcp = "server";
  assert.equal(f.action(), undefined);
  f.source.selection = { kind: "ready", files: [{ name: "text.txt", size: 1, payload: { kind: "text", name: "text.txt", text: "a" } }] };
  assert.ok(f.action()); delete f.source.selection;
  f.source.quotes = ["Quote"]; assert.ok(f.action());
});

test("existing persistence retains eligible ordinary fields and omits rich snapshots after duplication", () => {
  const f = fixture();
  f.source.quotes = ["Quote"];
  f.source.selection = { kind: "ready", files: [{ name: "file", size: 1, payload: { kind: "text", name: "file", text: "a" } }] };
  f.source.instructions = { path: "/project/AGENTS.md", text: "Reviewed" }; f.source.mcp = "server";
  f.action().run();
  const snapshot = draftSnapshot(f.workspace, {}, [], [], []);
  assert.equal(snapshot.items.length, 2);
  for (const item of snapshot.items) {
    for (const field of ["selection", "quotes", "instructions", "mcp", "queue", "history"]) assert.equal(item[field], undefined);
    assert.equal(item.text, f.source.text); assert.equal(item.model, f.source.model);
  }
  assert.equal(f.workspace.active.selection.files.length, 1);
});
