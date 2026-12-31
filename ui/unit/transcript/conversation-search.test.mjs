import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { conversationMatches, conversationMarkdown, turnMarkdown, turnMessages, turnSource } = await loadSource("transcript/conversation-copy.ts");

test("loaded message search returns exact recorded turns, steering and finished replies without tool or context text", () => {
  const first = {}, second = {}, unknown = {};
  const a = turnSource(first, "First question", [{ name: "attachment-marker", text: "private-bytes" }], ["quoted-marker"]);
  a.progress("provisional-marker");
  a.tool({ tool: "tool-marker", permissions: [] }, "completed");
  a.instruction("Follow up with two\nlines");
  const b = turnSource(second, "Second question", [], []);
  b.finish("Public completed REPLY marker");
  const body = { children: [unknown, first, second] };
  for (const query of ["", "  ", "attachment-marker", "private-bytes", "quoted-marker", "provisional-marker", "tool-marker"])
    assert.deepEqual(conversationMatches(body, query), [], query);
  assert.deepEqual(conversationMatches(body, "question").map(({ row, turn }) => [row, turn]), [[first, 1], [second, 2]]);
  assert.equal(conversationMatches(body, "two lines")[0].row, first);
  assert.equal(conversationMatches(body, "reply marker")[0].row, second);
  assert.equal(conversationMatches({ children: [second] }, "question")[0].row, second);
  assert.deepEqual(conversationMatches({ children: [] }, "question"), []);
});

test("excerpt includes a late match, is bounded, and reads the latest completed source", () => {
  const row = {}, body = { children: [row] };
  const source = turnSource(row, "Question", [], []);
  assert.deepEqual(conversationMatches(body, "needle"), []);
  source.finish("prefix ".repeat(80) + "Needle phrase" + " suffix".repeat(80));
  const { excerpt } = conversationMatches(body, "needle phrase")[0];
  assert.match(excerpt, /Needle phrase/);
  assert.ok(excerpt.startsWith("…") && excerpt.endsWith("…"));
  assert.ok(excerpt.length <= 202);
  assert.ok(conversationMatches(body, "prefix ".repeat(60))[0].excerpt.length <= 202);
});

test("identical excerpts keep distinct turn identities and repeated matches within one turn appear once", () => {
  const first = {}, unrelated = {}, later = {}, unknown = {};
  const source = turnSource(first, "Deployment failed", [], []);
  source.instruction("Deployment failed again"); source.finish("Deployment failed twice");
  turnSource(unrelated, "Unrelated prompt", [], []).finish("Another answer");
  turnSource(later, "Deployment failed", [], []).finish("Deployment failed");
  const body = { children: [unknown, first, unrelated, unknown, later] };
  assert.deepEqual(conversationMatches(body, "DEPLOYMENT  \n FAILED"), [
    { row: first, turn: 1, excerpt: "Deployment failed" },
    { row: later, turn: 3, excerpt: "Deployment failed" },
  ]);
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

test("preview projects recorded sent messages and completed text without context, tools or provisional updates", () => {
  const row = {};
  const source = turnSource(row, " Initial\r\nmessage ", [{ name: "private.txt", text: "private bytes" }], ["quoted context"], "instructions");
  source.instruction(" First steering "); source.instruction("Second steering");
  source.progress("Provisional text");
  source.tool({ tool: "tool marker", permissions: [] }, "completed");
  source.uncertainCall("uncertain marker", "warning marker");
  const earlier = turnMessages(row);
  assert.deepEqual(earlier, { prompts: ["Initial\nmessage", "First steering", "Second steering"], reply: "" });
  source.finish(" **Completed**\r\n<script>literal</script> ");
  assert.deepEqual(turnMessages(row), {
    prompts: ["Initial\nmessage", "First steering", "Second steering"], reply: "**Completed**\n<script>literal</script>",
  });
  assert.equal(earlier.reply, "", "An earlier projection does not stream source changes");
  earlier.prompts.push("Caller mutation");
  assert.equal(turnMessages(row).prompts.length, 3, "Projections cannot mutate the recorded source");
  assert.equal(turnMessages({}), undefined);
});
