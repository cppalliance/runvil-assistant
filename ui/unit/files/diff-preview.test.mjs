import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { renderDiff, diffLocations } = await loadSource("files/diff-preview.ts");

function fixture(t) {
  const previous = globalThis.document;
  function node(tag) {
    return {
      tag, children: [], get firstElementChild() { return this.children[0]; }, dataset: {}, attributes: {}, text: "", classList: { remove() {} },
      set textContent(value) { this.text = value; this.children = []; },
      get textContent() { return this.text + this.children.map(child => child.textContent).join(""); },
      append(...children) { for (const child of children) {
        if (typeof child === "string") { const text = node("text"); text.textContent = child; this.children.push(text); }
        else if (child.tag === "fragment") this.children.push(...child.children);
        else this.children.push(child);
      } },
      replaceChildren(...children) { this.text = ""; this.children = []; this.append(...children); },
      setAttribute(name, value) { this.attributes[name] = value; },
    };
  }
  globalThis.document = { createElement: node, createDocumentFragment: () => node("fragment") };
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  return node("root");
}

const patch = (before, after) => `--- ${before}\n+++ ${after}\n@@ -1 +1 @@\n-old\n+new\n`;

test("per-file counts include only validated body additions and deletions across hunks", t => {
  const root = fixture(t);
  const source = [
    "diff --git a/sample b/sample", "index abc..def 100644", "--- a/sample", "+++ b/sample",
    "@@ -1,2 +1,3 @@", " same", "--- old-looking header", "+++ new-looking header", "+second",
    "@@ -5 +6 @@", "-old", "+new", "\\ No newline at end of file", "",
  ].join("\r\n");
  assert.equal(renderDiff(root, source), true);
  const summary = root.children[0].children[0].children[0];
  assert.equal(summary.textContent, "b/sample");
  assert.equal(summary.attributes["aria-label"], "b/sample, 3 added lines, 2 deleted lines");
  assert.deepEqual(summary.children[1].dataset, { added: "+3", deleted: "−2" });
  assert.equal(summary.children[1].attributes["aria-hidden"], "true");
  assert.equal(summary.children[1].textContent, "");
  assert.match(root.textContent, /--- old-looking header/u);
});

test("filenames preserve quoted and spaced payloads and use the old name for deletions", t => {
  const root = fixture(t);
  assert.equal(renderDiff(root, patch('"a/old name"', '"b/new name"')
    + "--- a/gone file\tdate\n+++ /dev/null\tdate\n@@ -1 +0,0 @@\n-removed\n"), true);
  const summaries = root.children[0].children.map(details => details.children[0]);
  assert.equal(summaries[0].children[0].textContent, '"b/new name"');
  assert.equal(summaries[1].children[0].textContent, "a/gone file\tdate");
  assert.deepEqual(summaries[1].children[1].dataset, { added: "+0", deleted: "−1" });
});

test("invalid and oversized patches leave the existing view untouched for the caller's fallback", t => {
  const root = fixture(t);
  root.textContent = "Existing view";
  const malformed = "--- a/broken\n+++ b/broken\n@@ -1,2 +1 @@\n-old\n+new\n";
  for (const source of [malformed, patch("a/valid", "b/valid") + malformed,
    "--- a/binary\n+++ b/binary\n@@ -1 +1 @@\n-old\n+\0\n",
    "--- a/big\n+++ b/big\n@@ -1 +1 @@\n-old\n+" + "x".repeat(65536)]) {
    assert.equal(renderDiff(root, source), false);
    assert.equal(root.textContent, "Existing view");
    assert.deepEqual(root.children, []);
  }
});

const descendants = node => [node, ...node.children.flatMap(descendants)];
test("diff syntax preserves rows and separate versions across multiline strings and hunks", t => {
  const root = fixture(t);
  const source = ["--- a/code.js", '+++ "b/code.js"', "@@ -1,2 +1,2 @@",
    "-const text = `old", "+const text = `new", " unchanged`;",
    "@@ -20 +20 @@", "-let old = 1;", "+let next = 2;", ""].join("\n");
  assert.equal(renderDiff(root, source), true);
  const rows = descendants(root).filter(node => node.tag === "p");
  assert.deepEqual(rows.map(row => row.textContent), ["-const text = `old", "+const text = `new", " unchanged`;", "-let old = 1;", "+let next = 2;"]);
  for (const row of [rows[0], rows[1], rows[3], rows[4]]) {
    assert.ok(descendants(row).some(node => node.className === "syntax-2"));
  }
  assert.ok(descendants(rows[2]).some(node => node.className === "syntax-3" && node.textContent.includes("unchanged")));
});

test("unknown or ambiguous filename hints keep a valid diff literal", t => {
  const root = fixture(t);
  for (const name of ["b/code.unknown", '"b/code\\t.js"']) {
    assert.equal(renderDiff(root, patch("a/code", name)), true);
    assert.equal(descendants(root).filter(node => node.className?.startsWith("syntax-")).length, 0);
  }
});

test("location snapshots retain real addresses, duplicate names and overlapping hunks with render identity", t => {
  const root = fixture(t);
  const source = patch("a/same", "same") + "--- same\n+++ /dev/null\n@@ -40 +0,0 @@\n-old\n@@ -40 +0,0 @@\n-again\n\\ No newline at end of file\n";
  assert.equal(diffLocations(root), undefined);
  assert.equal(renderDiff(root, source), true);
  const snapshot = diffLocations(root);
  assert.equal(diffLocations(root), snapshot);
  assert.deepEqual(snapshot.files.map(file => file.name), ["same", "same"]);
  assert.deepEqual(snapshot.files[0].lines.map(({ before, after }) => [before, after]), [[1, null], [null, 1]]);
  assert.deepEqual(snapshot.files[1].lines.map(({ before, after }) => [before, after]), [[40, null], [40, null]]);
  assert.deepEqual(snapshot.files[1].lines.map(({ row }) => row.textContent), ["-old", "-again"]);
  assert.equal(renderDiff(root, "unsupported"), false);
  assert.equal(diffLocations(root), snapshot);
  assert.equal(renderDiff(root, source), true);
  assert.notEqual(diffLocations(root), snapshot);
  root.replaceChildren();
  assert.equal(diffLocations(root), undefined);
});
