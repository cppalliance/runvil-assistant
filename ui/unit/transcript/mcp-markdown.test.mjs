import assert from "node:assert/strict";
import { test } from "node:test";
import { fromMarkdown } from "mdast-util-from-markdown";
import { loadSource } from "../load-source.mjs";

const { conversationMarkdown, turnSource } = await loadSource("transcript/conversation-copy.ts");

test("copied plugin labels retain their exact meaning after Markdown parsing", () => {
  const row = {};
  const source = turnSource(row, "Choose a tool", [], []);
  const server = "team  demo";
  const args = '{"who":"Ada  Lee"}';
  const calls = [
    ["send  now", "completed"],
    ["send\\u0020\\u0020now", "declined"],
    ["Zoë [say](hi) </details> `", "failed"],
  ];
  const labels = calls.map(([tool, outcome], index) => {
    const request = { kind: "permission", id: "turn", step: index + 1, request: 1, action: "invoke", target: args, details: [["Server", server]], automatic: false };
    const description = { step: index + 1, tool, permissions: [{ request, approved: outcome !== "declined" }] };
    source.tool(description, outcome);
    return description.tool;
  });
  assert.notEqual(labels[0], labels[1]);
  const markdown = conversationMarkdown("Example", { children: [row] });
  const list = fromMarkdown(markdown).children.find(node => node.type === "list");
  const items = list.children.map(item => item.children[0].children);
  assert.deepEqual(items.map(nodes => nodes.filter(node => node.type === "inlineCode").map(node => node.value)),
    labels.map(label => [label, args]));
  assert.equal(items[1][0].value, "Declined ");
  assert.equal(items[2][0].value, "Failed ");
});

test("an uncertain plugin call keeps the title literal and its warning separate", () => {
  const row = {};
  const source = turnSource(row, "Stop", [], []);
  const title = 'Outcome unknown · demo · "send\\\\u0020\\\\u0020now"';
  source.uncertainCall(title, "Check before retrying.");
  const markdown = conversationMarkdown("Example", { children: [row] });
  const paragraph = fromMarkdown(markdown).children.findLast(node => node.type === "paragraph");
  assert.deepEqual(paragraph.children.map(node => [node.type, node.value]),
    [["inlineCode", title], ["text", ". Check before retrying."]]);
});
