import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
import { installMarkdownDOM, Node, nodes } from "./markdown-typography-dom.mjs";
const { codeContent, codeLines, codeLanguage } = await loadSource("transcript/code-highlight.ts");

test("block rendering preserves exact source and element metadata", t => {
  installMarkdownDOM(t);
  const root = new Node("code"); root.className = "existing";
  const text = '// Comment\r\nconst value = "<img src=x>\u96ea";\r\n';
  codeContent(root, text, "JS");
  assert.equal(root.textContent, text);
  assert.equal(root.className, "existing");
  assert.ok(nodes(root).some(node => node.className === "syntax-2"));
  assert.ok(nodes(root).every(node => ["code", "span", "text"].includes(node.tag)));
  assert.deepEqual(codeLanguage("JS"), { label: "JavaScript", extension: "js" });
  assert.equal(codeLanguage("unknown"), undefined);
});

test("line fragments preserve empty rows, CRLF and nested multiline tokens", t => {
  installMarkdownDOM(t);
  const lines = ['const text = `first ${', '  "nested"', '} last`;\r', '', '// tail\r\n', ''];
  const contents = codeLines(lines, "javascript");
  assert.equal(contents.length, lines.length);
  assert.deepEqual(contents.map(node => node.textContent), lines);
  assert.ok(nodes(contents[0]).some(node => node.className === "syntax-3"));
  assert.ok(nodes(contents[1]).some(node => node.className === "syntax-3" && node.textContent.includes("nested")));
  assert.ok(nodes(contents[2]).some(node => node.className === "syntax-3" && node.textContent.includes("last")));
  assert.notEqual(codeLines(lines, "js")[0], contents[0]);
  assert.deepEqual(codeLines([], "js"), []);
  assert.deepEqual(codeLines([""], "js").map(node => node.textContent), [""]);
});

test("unknown languages and whole-call budgets produce exact literal fragments", t => {
  installMarkdownDOM(t);
  for (const [lines, language] of [
    [["const value = 1;"], "unknown"],
    [["x".repeat(1001), "const value = 1;"], "js"],
    [Array(501).fill("let x = 1;"), "js"],
    [Array(20).fill("x".repeat(500)), "js"],
    [["a\n".repeat(500), "const value = 1;"], "js"],
  ]) {
    const contents = codeLines(lines, language);
    assert.deepEqual(contents.map(node => node.textContent), lines);
    assert.ok(contents.every(content => nodes(content).every(node => node.tag !== "span")));
    const block = new Node("code"); codeContent(block, lines.join("\n"), language);
    assert.equal(block.textContent, lines.join("\n"));
    assert.ok(nodes(block).every(node => node.tag !== "span"));
  }
});
