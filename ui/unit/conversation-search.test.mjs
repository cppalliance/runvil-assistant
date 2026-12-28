import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./load-source.mjs";
const { conversationMatch, conversationMarkdown, turnMarkdown, turnSource } = await loadSource("conversation-copy.ts");

test("loaded message search finds first exact row, steering and finished replies without searching tool or context text", () => {
  const first = {}, second = {}, unknown = {};
  const a = turnSource(first, "First question", [{ name: "attachment-marker", text: "private-bytes" }], ["quoted-marker"]);
  a.progress("provisional-marker");
  a.tool({ tool: "tool-marker", permissions: [] }, "completed", null);
  a.instruction("Follow up with two\nlines");
  const b = turnSource(second, "Second question", [], []);
  b.finish("Public completed REPLY marker");
  const body = { children: [unknown, first, second] };
  for (const query of ["", "  ", "attachment-marker", "private-bytes", "quoted-marker", "provisional-marker", "tool-marker"])
    assert.equal(conversationMatch(body, query), undefined, query);
  assert.equal(conversationMatch(body, "question").row, first);
  assert.equal(conversationMatch(body, "two lines").row, first);
  assert.equal(conversationMatch(body, "reply marker").row, second);
  assert.equal(conversationMatch({ children: [second] }, "question").row, second);
  assert.equal(conversationMatch({ children: [] }, "question"), undefined);
});

test("excerpt includes a late match, is bounded, and reads the latest completed source", () => {
  const row = {}, body = { children: [row] };
  const source = turnSource(row, "Question", [], []);
  assert.equal(conversationMatch(body, "needle"), undefined);
  source.finish("prefix ".repeat(80) + "Needle phrase" + " suffix".repeat(80));
  const { excerpt } = conversationMatch(body, "needle phrase");
  assert.match(excerpt, /Needle phrase/);
  assert.ok(excerpt.startsWith("…") && excerpt.endsWith("…"));
  assert.ok(excerpt.length <= 202);
  assert.ok(conversationMatch(body, "prefix ".repeat(60)).excerpt.length <= 202);
});

test("one-turn Markdown reuses conversation formatting without neighbors, heading or attachment bytes", () => {
  const row = {}, other = {};
  const source = turnSource(row, "Question", [{ name: "note.txt", text: "private-bytes" }], ["Quoted"]);
  source.progress("Public update"); source.instruction("Correction"); source.finish("**Answer**");
  turnSource(other, "Neighbor", [], []).finish("Other answer");
  const text = turnMarkdown(row);
  assert.equal(text, 'Question\n\n> Quoted\n\nUser context\n\nAttachments:\n- `note.txt`\n\n<details><summary>1 previous message</summary>\n\nPublic update\n</details>\n\nCorrection\n\n**Answer**\n');
  assert.equal(conversationMarkdown("Title", { children: [row] }), "# Title\n\n" + text);
  assert.equal(turnMarkdown({}), "");
  assert.equal(turnMarkdown(row), text);
  assert.doesNotMatch(text, /private-bytes|Neighbor|Other answer/);
});
