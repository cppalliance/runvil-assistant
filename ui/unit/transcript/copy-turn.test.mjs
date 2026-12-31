import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { turnMarkdown, turnSource } = await loadSource("transcript/conversation-copy.ts");

test("copy turn uses only the selected public record, with attachment names and literal Markdown", () => {
  const first = {}, other = {};
  const source = turnSource(first, "Explain **this**", [
    { name: "note.txt", payload: { kind: "toolFile", name: "note.txt", text: "PRIVATE_BODY" } },
  ], ["quoted line"]);
  turnSource(other, "OTHER_PROMPT", [], []).finish("OTHER_ANSWER");
  source.finish("## Result\n\n```txt\n<literal>\n```");
  const copied = turnMarkdown(first);
  assert.equal(copied, "Explain **this**\n\n> quoted line\n\nUser context\n\nAttachments:\n- `note.txt`\n\n## Result\n\n```txt\n<literal>\n```\n");
  assert.ok(!copied.includes("PRIVATE_BODY"));
  assert.ok(!copied.includes("OTHER_"));
  assert.equal(turnMarkdown({}), "");
});
