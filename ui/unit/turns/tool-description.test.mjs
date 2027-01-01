import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { permissionDetails } = await loadSource("turns/tool-description.ts");

class Node {
  constructor(tag, value = "") { this.tag = tag; this.value = value; }
  children = []; dataset = {}; attributes = new Map();
  setAttribute(name, value) { this.attributes.set(name, value); }
  append(...nodes) { this.children.push(...nodes.map(node => typeof node === "string" ? new Node("text", node) : node)); }
  get textContent() { return this.value + this.children.map(node => node.textContent).join(""); }
  set textContent(value) { this.value = value; this.children = []; }
}
beforeEach(t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = { createElement: tag => new Node(tag) };
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else delete globalThis.document;
  });
});
const descendants = node => [node, ...node.children.flatMap(descendants)];
const links = node => descendants(node).filter(node => node.tag === "a");
const request = details => ({ action: "https://example.com/action", target: "/project/readme.txt", details });

test("Reason links preserve literal text, punctuation, field order and duplicate rows", () => {
  const text = "Read (HTTPS://EXAMPLE.com/docs?q=one#part), then http://example.org/a.\n<script>literal</script> **plain**";
  const fields = [["Reason", text], ["Scope", "https://example.com/scope"], ["Reason", "Again https://example.com/docs!"],
    ["reason", "https://example.com/lower"], ["Reason ", "https://example.com/space"]];
  const original = request(fields);
  const before = structuredClone(original);
  for (const navigate of [false, true]) {
    const rendered = permissionDetails(original, navigate);
    assert.deepEqual(rendered.children.filter(node => node.tag === "dt").map(node => node.textContent),
      ["Action", "Target", ...fields.map(([label]) => label)]);
    assert.deepEqual(rendered.children.filter(node => node.tag === "dd").map(node => node.textContent),
      [original.action, original.target, ...fields.map(([, value]) => value)]);
    assert.deepEqual(links(rendered).map(node => [node.textContent, node.dataset.url]), [
      ["HTTPS://EXAMPLE.com/docs?q=one#part", "https://example.com/docs?q=one#part"],
      ["http://example.org/a", "http://example.org/a"],
      ["https://example.com/docs", "https://example.com/docs"],
    ]);
    assert.ok(links(rendered).every(node => node.className === "web-link" && !node.attributes.has("href")));
    assert.equal(descendants(rendered).some(node => ["script", "img", "strong"].includes(node.tag)), false);
    assert.equal(descendants(rendered).filter(node => node.className === "file-reference").length, navigate ? 1 : 0);
  }
  assert.deepEqual(original, before);
});

test("ineligible URLs remain complete literal text and do not prevent later eligible links", () => {
  for (const value of ["javascript:alert(1)", "data:text/html,bad", "file:///project/readme", "mailto:a@example.com", "//example.com",
    "https://", "https://name:secret@example.com", "https://name@example.com", "https://example.com/\u202Etxt",
    "https://example.com/a\u0001b", "https://example.com/" + "x".repeat(8192)]) {
    const text = value + " and https://example.org/end.";
    const rendered = permissionDetails(request([["Reason", text]]));
    assert.equal(rendered.children.at(-1).textContent, text);
    assert.deepEqual(links(rendered).map(node => node.dataset.url), ["https://example.org/end"]);
  }
});

test("URL delimiters retain balanced endings and exclude unmatched surrounding punctuation", () => {
  for (const [text, url] of [
    ["https://en.wikipedia.org/wiki/Function_(mathematics)", "https://en.wikipedia.org/wiki/Function_(mathematics)"],
    ["See (https://en.wikipedia.org/wiki/Function_(mathematics)).", "https://en.wikipedia.org/wiki/Function_(mathematics)"],
    ["[https://example.com/docs].", "https://example.com/docs"],
    ["{https://example.com/docs}!", "https://example.com/docs"],
    ["(http://[::1]).", "http://[::1]/"],
    ["https://example.com/a%29.", "https://example.com/a%29"],
  ]) {
    const rendered = permissionDetails(request([["Reason", text]]));
    assert.equal(rendered.children.at(-1).textContent, text);
    assert.deepEqual(links(rendered).map(node => node.dataset.url), [url]);
  }
});
