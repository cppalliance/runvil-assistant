import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { renderMarkdown } = await loadSource("transcript/markdown.ts", { "./file-snapshot": "./code-reader.mjs" });
const { openFileButton, lookupSnapshot } = await loadSource("files/file-snapshot.ts");
class Node {
  constructor(tag, value = "") { this.tag = tag; this.value = value; }
  children = []; attributes = new Map(); className = "";
  classList = {
    add: value => { this.className = [this.className, value].filter(Boolean).join(" "); },
    remove: value => { this.className = this.className.split(" ").filter(name => name !== value).join(" "); },
    toggle: () => false,
  };
  get textContent() { return this.value + this.children.map(child => child.textContent).join(""); }
  set textContent(value) { this.value = value; this.children = []; }
  append(...nodes) {
    for (let node of nodes) {
      if (typeof node === "string") node = new Node("text", node);
      if (node.tag === "fragment") this.append(...node.children);
      else this.children.push(node);
    }
  }
  replaceChildren(...nodes) { this.children = []; this.value = ""; this.append(...nodes); }
  setAttribute(name, value) { this.attributes.set(name, value); }
}
beforeEach(t => {
  const names = ["document", "codeSnapshots"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, { codeSnapshots: [], document: {
    createElement: tag => new Node(tag), createElementNS: (_, tag) => new Node(tag),
    createDocumentFragment: () => new Node("fragment"),
  } });
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
});
const nodes = root => [root, ...root.children.flatMap(nodes)];

test("provisional incomplete code stays literal and selectable without mutable actions", () => {
  const root = new Node("main"), code = "<script>literal</script>  \n\tconst snow = '雪';";
  assert.equal(renderMarkdown(root, "```ts\n" + code, { codeActions: false }), true);
  assert.equal(nodes(root).find(node => node.tag === "code").textContent, code);
  assert.equal(nodes(root).find(node => node.tag === "pre").tabIndex, 0);
  assert.equal(nodes(root).filter(node => node.tag === "button").length, 0);
  assert.equal(nodes(root).some(node => ["script", "img", "iframe"].includes(node.tag)), false);
  assert.deepEqual(codeSnapshots, []);
});

test("only explicit code-reader rendering creates literal snapshots with the original language label", () => {
  const root = new Node("main");
  const text = "const 雪 = '<script>literal</script>';  \n\tkeepSpaces();";
  const markdown = "```typescript\n" + text + "\n```\n\n```md\n**literal**\n```\n\n```\nplain\n```\n\n```\n```";
  assert.equal(renderMarkdown(root, markdown), true);
  assert.deepEqual(codeSnapshots, [], "Progress and Files previews are not answer reader actions");
  assert.equal(renderMarkdown(root, markdown, { codeViews: true }), true);
  assert.deepEqual(codeSnapshots, [
    { name: "Code (typescript)", text }, { name: "Code (md)", text: "**literal**" }, { name: "Code block", text: "plain" },
  ]);
  assert.equal(nodes(root).filter(node => node.attributes.get("aria-label") === "View code in Files").length, 3);
  assert.equal(nodes(root).some(node => ["script", "img", "iframe"].includes(node.tag)), false);
  assert.equal(nodes(root).find(node => node.tag === "code").textContent, text);
});

test("a language-looking path stays only a display label, never a resource or rich-preview filename", () => {
  const root = new Node("main");
  renderMarkdown(root, "```/project/readme.md\n![private](file:///hidden)\n```", { codeViews: true });
  assert.deepEqual(codeSnapshots, [{ name: "Code (/project/readme.md)", text: "![private](file:///hidden)" }]);
  assert.equal("path" in codeSnapshots[0], false);
  assert.doesNotMatch(codeSnapshots[0].name, /\.(md|markdown|diff|patch)$/i);
});

test("the extracted snapshot owner keeps exact object identity and rejects copied display attributes", () => {
  const first = { name: "Code (typescript)", text: "first\r\n\tline  " };
  const second = { name: first.name, text: "second" };
  const a = openFileButton(first), b = openFileButton(second);
  assert.equal(lookupSnapshot(a), first);
  assert.equal(lookupSnapshot(b), second);
  const copied = new Node("button"); copied.className = a.className; copied.textContent = a.textContent;
  assert.equal(lookupSnapshot(copied), undefined);
  assert.equal(a.attributes.get("aria-controls"), "file-viewer");
  assert.equal(a.attributes.get("aria-expanded"), "false");
});
