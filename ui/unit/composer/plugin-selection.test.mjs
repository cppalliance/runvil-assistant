import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { FollowUps, samePlugins } = await loadSource("composer/follow-ups.ts");
const { buildTurnInput, FollowUpSync } = await loadSource("composer/follow-up-sync.ts");
const { message } = await loadSource("transport/socket-events.ts");
const input = plugins => ({ prompt: "Read later", files: [], quotes: [], plugins });

test("turn input preserves captured plugins while only direct sends include current MCP and instructions", () => {
  const chat = { id: "chat", project: "project", effort: "high", maxTokens: 1024, maxToolCalls: 4, mcp: "server", instructions: "current" };
  const submission = { message: input(["captured"]), fromQueue: false, remaining: { text: "", queue: [] } };
  const direct = buildTurnInput(chat, submission, "saved-id", "model");
  assert.equal(direct.id, "saved-id");
  assert.equal(direct.mcp, "server");
  assert.equal(direct.instructions, "current");
  assert.equal(direct.maxTokens, 1024);
  chat.maxTokens = 2048;
  chat.maxToolCalls = 2;
  const queued = buildTurnInput(chat, { ...submission, fromQueue: true }, "queued-id", "model");
  assert.equal(queued.mcp, null);
  assert.equal(queued.instructions, null);
  submission.message.plugins.push("changed-later");
  assert.deepEqual(direct.plugins, ["captured"]);
  assert.deepEqual(queued.plugins, ["captured"]);
  assert.equal(queued.project, "project");
  assert.equal(queued.effort, "high");
  assert.equal(queued.maxTokens, 2048, "queued messages use the setting when they start");
  assert.equal(direct.maxTokens, 1024, "the earlier turn remains frozen");
  assert.equal(direct.maxToolCalls, 4, "running turn retains its budget");
  assert.equal(queued.maxToolCalls, 2, "queued turn captures the current choice at start");
});

test("queued input captures plugins independently of later edits and keeps them through reload", () => {
  const queue = new FollowUps();
  const selection = ["installed-plugin"];
  queue.add(input(selection));
  selection.push("later-plugin");
  assert.deepEqual(queue.messages[0].plugins, ["installed-plugin"]);
  const saved = queue.snapshot("Keep draft");
  const restored = new FollowUps();
  restored.restore(saved.queue, null);
  let sent;
  restored.advance("Changed draft", true, submission => { sent = submission; return "sent"; });
  assert.deepEqual(sent.message.plugins, ["installed-plugin"]);
  assert.equal(sent.message.prompt, "Read later");
  assert.equal(restored.messages.length, 0);
});

test("plugin-only queue edits get a new identity and selection changes are sent to recovery", () => {
  const queue = new FollowUps();
  queue.add(input(null));
  const original = queue.messages[0];
  const draft = { ...input(["draft-plugin"]), start: 1, end: 4, direction: "forward" };
  queue.beginEdit(original, draft);
  assert.equal(queue.finishEdit(true, input([])), draft);
  assert.notEqual(queue.messages[0].id, original.id);
  assert.deepEqual(queue.messages[0].plugins, []);
  const key = { thread: "chat", id: "turn" };
  const initial = { text: "", queue: [{ id: "row", text: "Same", plugins: null }] };
  const sync = new FollowUpSync(key, initial), commands = [];
  sync.remember({ ...initial, queue: [{ ...initial.queue[0], plugins: [] }] }, command => { commands.push(command); return true; });
  assert.deepEqual(commands[0].queue[0].plugins, []);
  assert.equal(samePlugins(null, null), true);
  assert.equal(samePlugins(null, []), false);
  assert.equal(samePlugins(null, ["installed-plugin"]), false);
  assert.equal(samePlugins(["a", "b"], ["b", "a"]), true);
  assert.equal(samePlugins(["a", "a"], ["a", "b"]), false);
  assert.equal(samePlugins(["a", "a"], ["a"]), true);
});

test("explicit all, none and unavailable plugin choices survive decoding", () => {
  const draft = { id: crypto.randomUUID(), text: "Keep", model: "test", title: null,
    effort: null, maxTokens: null, project: null, pinned: false, plugins: null };
  const ready = { kind: "ready", readStates: { states: [] }, active: [], archivedThreads: [], idleDraftRecovery: [], queuedDraftRecovery: [], projects: [], unsaved: false, approvalsDisabled: false,
    providers: [], models: {}, plugins: [{ name: "installed-plugin", version: "1" }],
    drafts: { chatSettings: [], idleDrafts: [], queuedDrafts: [], appearance: { theme: "dark", sendKey: "enter", taskbarAttention: "all", hidePinned: false, hideProjects: false, pinnedProjects: [] },
      selected: 0, items: [draft, { ...draft, plugins: [] }, { ...draft, plugins: ["missing-plugin"] }] } };
  const parsed = message.parse(ready);
  assert.deepEqual(parsed.drafts.items.map(item => item.plugins), [null, [], ["missing-plugin"]]);
  assert.deepEqual(parsed.plugins, [{ name: "installed-plugin", version: "1" }]);
  const missingPlugins = structuredClone(ready);
  delete missingPlugins.plugins;
  assert.equal(message.safeParse(missingPlugins).success, false);
  const missingTheme = structuredClone(ready);
  delete missingTheme.drafts.appearance.theme;
  assert.equal(message.safeParse(missingTheme).success, false);
});
