import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { showInterruptedAnswer, finishInterruptedAnswer } = await loadSource("turns/interrupted-answer.ts", {
  "./clipboard": "./turns/interrupted-view.mjs", "./conversation-copy": "./turns/interrupted-view.mjs",
});
const { message } = await loadSource("transport/socket-events.ts");

class Node {
  children = []; attributes = new Map(); textContent = "";
  classes = new Set(["formatted"]);
  classList = { remove: name => this.classes.delete(name) };
  setAttribute(key, value) { this.attributes.set(key, value); }
  append(node) { this.children.push(node); node.parent = this; }
  remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); }
}
beforeEach(t => {
  globalThis.document = { createElement: () => new Node() };
  t.after(() => { delete globalThis.document; });
});
function view() {
  const row = new Node();
  return { row, answer: new Node(), finish(text) { row.markdown = "Prompt\n\n" + text; } };
}

test("retained text stays literal and copy sources include the final failure without changing the answer", () => {
  const target = view(), text = "  <img src=x> **unfinished\n```rust\nÎ±";
  showInterruptedAnswer(target, { kind: "interruptedAnswer", id: "turn", text, truncated: false });
  assert.equal(target.answer.textContent, text);
  assert.equal(target.answer.classes.has("formatted"), false, "Retained source keeps literal whitespace after a formatted preview");
  assert.equal(target.row.children[0].attributes.get("role"), "note");
  assert.match(target.row.children[0].textContent, /Saved for reference/);
  assert.doesNotMatch(target.row.children[0].textContent, /not included in follow-ups/);
  target.answer.textContent = ""; // Same-window rejoin cleared provisional output.
  assert.equal(finishInterruptedAnswer(target, "Connection failed."), true);
  assert.equal(target.answer.textContent, text);
  const controls = target.row.children.at(-1);
  assert.equal(controls.source, text);
  assert.match(controls.markdown, /unfinished/);
  assert.match(controls.markdown, /Saved for reference.*\n\nConnection failed/s);
  finishInterruptedAnswer(target, "Connection failed.");
  assert.equal(target.row.children.length, 2, "repeated finalization does not duplicate controls");
});

test("replayed clipped prefixes explain truncation while ordinary failures have no retained answer", () => {
  const target = view();
  assert.equal(finishInterruptedAnswer(target, "Failed"), false);
  showInterruptedAnswer(target, { kind: "interruptedAnswer", id: "turn", text: "prefix", truncated: true });
  assert.match(target.row.children[0].textContent, /Only the first part was retained/);
  showInterruptedAnswer(target, { kind: "interruptedAnswer", id: "turn", text: "prefix", truncated: true });
  assert.equal(target.row.children.length, 1);
  finishInterruptedAnswer(target, "Failed");
  assert.match(target.row.children.at(-1).markdown, /first part/);
});

test("the runtime contract accepts interrupted display records for live events and completed history", () => {
  const key = { thread: crypto.randomUUID(), id: crypto.randomUUID() };
  const event = { kind: "interruptedAnswer", id: key.id, text: "prefix", truncated: false };
  assert.deepEqual(message.parse({ kind: "turn", key, event }).event, event);
  assert.equal(message.safeParse({ kind: "turn", key, event: { ...event, truncated: "false" } }).success, false);
  const input = { thread: key.thread, id: key.id, model: "fixture", prompt: "Prompt", project: null,
    effort: null, maxTokens: null, maxToolCalls: null, chatInstructions: null, plugins: null, mcp: null, instructions: null, files: [], quotes: [] };
  const history = { kind: "history", turn: { input, elapsedMs: 1,
    events: [event, { kind: "failed", id: key.id, message: "Failure" }] } };
  assert.deepEqual(message.parse(history), history);
});
