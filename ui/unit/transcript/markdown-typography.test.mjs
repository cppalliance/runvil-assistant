import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";
import { installMarkdownDOM, Node, nodes } from "./markdown-typography-dom.mjs";

const { renderMarkdown } = await loadSource("transcript/markdown.ts");
beforeEach(installMarkdownDOM);

test("task markers stay read-only across mixed, nested, ordered and empty list items", () => {
  const root = new Node("div");
  const source = "- [ ] Review **source**\n  - [X] Nested `code`\n- Ordinary item\n- [x]\n\n9. [ ] Numbered\n10. [x] Done\n";
  assert.equal(renderMarkdown(root, source), true);
  const checkboxes = nodes(root).filter(node => node.tag === "input");
  assert.deepEqual(checkboxes.map(node => node.checked), [false, true, true, false, true]);
  assert.ok(checkboxes.every(node => node.type === "checkbox" && node.disabled && node.attributes.get("aria-label")));
  assert.equal(nodes(root).find(node => node.tag === "ol").start, 9);
  assert.equal(nodes(root).find(node => node.tag === "strong").textContent, "source");
  assert.equal(nodes(root).find(node => node.tag === "code").textContent, "code");
  assert.match(root.textContent, /Ordinary item/);
  assert.doesNotMatch(root.textContent, /\[[ xX]\]/);
});

test("escaped, entity-encoded, inline-code and non-list lookalikes remain literal", () => {
  const root = new Node("div");
  const source = "- \\[x] Escaped\n- &#91;x] Entity\n- [x]&#32;Encoded separator\n- `[x] code`\n- [x]suffix\n\n[ ] Plain paragraph\n\n```text\n- [x] fenced\n```\n\n-     [x] indented code";
  assert.equal(renderMarkdown(root, source, { codeActions: false }), true);
  assert.equal(nodes(root).filter(node => node.tag === "input").length, 0);
  assert.match(root.textContent, /\[x\] Escaped/);
  assert.match(root.textContent, /\[x\] Entity/);
  assert.match(root.textContent, /\[x\] code/);
  assert.match(root.textContent, /\[x\] fenced/);
  assert.match(root.textContent, /\[x\] indented code/);
});

test("task syntax takes precedence over reference definitions without rewriting source", () => {
  const root = new Node("div"), source = "- [x] **Done**\n- [ ]\n\n[x]: https://example.test\n";
  assert.equal(renderMarkdown(root, source), true);
  assert.deepEqual(nodes(root).filter(node => node.tag === "input").map(node => node.checked), [true, false]);
  assert.equal(root.textContent, "Done");
  assert.equal(source, "- [x] **Done**\n- [ ]\n\n[x]: https://example.test\n");
});

test("incomplete markers stay literal until recognized and raw markup stays inert", () => {
  const root = new Node("div");
  assert.equal(renderMarkdown(root, "- [x"), true);
  assert.equal(root.textContent, "[x");
  assert.equal(nodes(root).filter(node => node.tag === "input").length, 0);
  assert.equal(renderMarkdown(root, "- [x] <img src=x onerror=alert(1)>"), true);
  assert.equal(nodes(root).filter(node => node.tag === "input").length, 1);
  assert.equal(nodes(root).filter(node => ["img", "script"].includes(node.tag)).length, 0);
  assert.match(root.textContent, /<img src=x onerror=alert\(1\)>/);
});

test("headings retain page-relative semantic levels and tables expose column headers and a keyboard reader", () => {
  const root = new Node("div");
  assert.equal(renderMarkdown(root, "# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n\n| Name | State |\n| --- | --- |\n| Alpha | Ready |"), true);
  assert.deepEqual(nodes(root).filter(node => /^h[1-6]$/.test(node.tag)).map(node => node.tag), ["h2", "h3", "h4", "h5", "h6", "h6"]);
  const reader = nodes(root).find(node => node.className === "table-scroll");
  assert.equal(reader.tabIndex, 0);
  assert.equal(reader.attributes.get("aria-label"), "Scrollable table");
  assert.ok(nodes(root).filter(node => node.tag === "th").every(node => node.attributes.get("scope") === "col"));
});
