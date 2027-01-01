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

test("explicit fence aliases highlight without changing source or creating active markup", () => {
  const examples = [
    [["html", "xml", "svg", "markup"], '<script onclick="run()">alert("雪 &amp;")</script>'],
    [["css"], '.card { color: red; width: 12px; }'],
    [["js", "javascript", "ts", "typescript"], 'const value = "<img src=x onerror=run()>";\n\tcall(value);  '],
    [["json"], '{"safe": true, "value": 42}'], [["sh", "shell", "bash"], 'echo "$HOME" # literal'],
    [["py", "python"], 'def greet():\n\treturn "hello"'], [["rs", "rust"], 'fn main() { let value = 42; }'],
    [["sql"], 'SELECT value FROM records WHERE id = 42;'], [["yml", "yaml"], 'value: true\ncount: 42'],
    [["ps1", "powershell"], '$value = "hello"; Write-Output $value'],
  ];
  for (const [aliases, value] of examples) for (const alias of aliases) {
    const root = new Node("main");
    assert.equal(renderMarkdown(root, "```" + alias + "\n" + value + "\n```", { codeViews: true }), true);
    const code = nodes(root).find(node => node.tag === "code");
    assert.equal(code.textContent, value, alias);
    assert.ok(nodes(code).some(node => node.className.startsWith("syntax-")), alias);
    assert.ok(nodes(code).every(node => ["code", "span", "text"].includes(node.tag)), alias);
    assert.equal(codeSnapshots.at(-1).text, value);
  }
});

test("unknown labels and each UTF-16 resource budget retain plain source and code actions", () => {
  const cases = [
    ["unknown", 'const x = "plain";'], ["javascript/../../html", '<img src=x>'],
    ["js", ('const x = 1;\n').repeat(850)], ["js", '\n'.repeat(500)],
    ["js", 'x'.repeat(1001)], ["js", '雪'.repeat(1001)], ["js", '😀'.repeat(501)],
  ];
  for (const [language, value] of cases) {
    const root = new Node("main");
    renderMarkdown(root, "```" + language + "\n" + value + "\n```", { codeViews: true });
    const code = nodes(root).find(node => node.tag === "code");
    assert.equal(code.textContent, value);
    assert.equal(nodes(code).filter(node => node.tag === "span").length, 0);
    assert.equal(codeSnapshots.at(-1).text, value);
    assert.ok(nodes(root).some(node => node.attributes.get("aria-label") === "Copy code"));
  }
});

test("malformed quote, nesting, tag and assignment stress inputs remain exact inert text", { timeout: 5000 }, () => {
  const patterns = ['"\'`'.repeat(300), '([{'.repeat(300), '<a x="'.repeat(150), 'a'.repeat(900) + '=', '/\\*'.repeat(300)];
  for (const language of ["html", "css", "js", "ts", "json", "bash", "py", "rs", "sql", "yaml", "ps1"]) {
    for (const pattern of patterns) {
      const value = (pattern + "\n").repeat(10).trimEnd(), root = new Node("main");
      renderMarkdown(root, "~~~" + language + "\n" + value + "\n~~~");
      const code = nodes(root).find(node => node.tag === "code");
      assert.equal(code.textContent, value);
      assert.ok(nodes(code).every(node => ["code", "span", "text"].includes(node.tag)));
    }
  }
});

test("provisional incomplete code stays literal and selectable without mutable actions", () => {
  const root = new Node("main"), code = "<script>literal</script>  \n\tconst snow = '雪';";
  assert.equal(renderMarkdown(root, "```ts\n" + code, { codeActions: false, codeSaves: true }), true);
  assert.equal(nodes(root).find(node => node.tag === "code").textContent, code);
  assert.equal(nodes(root).find(node => node.tag === "pre").tabIndex, 0);
  assert.equal(nodes(nodes(root).find(node => node.tag === "code")).filter(node => node.tag === "span").length, 0);
  assert.equal(nodes(root).filter(node => node.tag === "button").length, 0);
  assert.equal(nodes(root).some(node => ["script", "img", "iframe"].includes(node.tag)), false);
  assert.deepEqual(codeSnapshots, []);
});

test("friendly language labels retain unknown literal labels and save requires explicit eligibility", () => {
  const cases = [["ts", "TypeScript"], ["JAVASCRIPT", "JavaScript"], ["ps1", "PowerShell"],
    ["html", "HTML"], ["xml", "XML"], ["svg", "SVG"], ["py", "Python"], ["rs", "Rust"],
    ["yml", "YAML"], ["bash", "Shell"], ["css", "CSS"], ["json", "JSON"], ["sql", "SQL"],
    ["../untrusted.sh", "../untrusted.sh"], ["", ""]];
  for (const [language, label] of cases) {
    const root = new Node("main"), source = "```" + language + "\n雪  \n\tvalue\n```";
    renderMarkdown(root, source, { codeViews: true });
    assert.equal(nodes(root).find(node => node.className === "snippet-bar").children[0].textContent, label);
    assert.equal(nodes(root).filter(node => node.attributes.get("aria-label") === "Save code as a file…").length, 0);
    renderMarkdown(root, source, { codeSaves: true });
    assert.equal(nodes(root).filter(node => node.attributes.get("aria-label") === "Save code as a file…").length, 1);
    assert.equal(nodes(root).find(node => node.tag === "code").textContent, "雪  \n\tvalue");
  }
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
