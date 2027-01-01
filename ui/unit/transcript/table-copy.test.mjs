import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";
import { loadSource } from "../load-source.mjs";
import { installMarkdownDOM, Node, nodes } from "./markdown-typography-dom.mjs";
const { renderMarkdown } = await loadSource("transcript/markdown.ts");
class Element extends Node {
  parentElement = null; connected = false; hidden = false; inert = false; visible = true;
  get isConnected() { return this.connected || !!this.parentElement?.isConnected; }
  append(...values) {
    super.append(...values);
    for (const child of this.children) child.parentElement = this;
  }
  replaceChildren(...values) {
    for (const child of this.children) child.parentElement = null;
    super.replaceChildren(...values);
  }
  closest() { return this.hidden || this.inert ? this : this.parentElement?.closest(); }
  checkVisibility() { return this.visible && (this.parentElement?.checkVisibility() ?? true); }
}
let writes;
beforeEach(t => {
  installMarkdownDOM(t);
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_, tag) => new Element(tag);
  document.createDocumentFragment = () => new Element("fragment");
  writes = [];
  const previous = new Map(["navigator", "window"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries({
    navigator: { clipboard: { writeText: async text => { writes.push(text); } } },
    window: { setTimeout: () => 0 },
  })) Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
});
function render(source) {
  const root = new Element("div"); root.connected = true;
  assert.equal(renderMarkdown(root, source), true);
  return { root, buttons: nodes(root).filter(node => node.title === "Copy table as Markdown") };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const parse = source => fromMarkdown(source, { extensions: [gfmTable()], mdastExtensions: [gfmTableFromMarkdown()] });

test("tables copy standalone inline Markdown without container prefixes or surrounding prose", async () => {
  const source = 'Before\n\n> | Left | Right |\n> | :--- | ---: |\n> | **bold** &amp; \\*star\\* | `a\\|b` |\n\n- | Name | Value |\n  | --- | --- |\n  | [site](<https://example.com>) | ![alt](image.png) |\n\nAfter';
  const { buttons } = render(source);
  assert.equal(buttons.length, 2); assert.deepEqual(writes, []);
  buttons[0].onclick(); buttons[1].onclick(); await settle();
  assert.equal(writes[0], '| Left | Right |\n| :--- | ---: |\n| **bold** &amp; \\*star\\* | `a\\|b` |');
  assert.equal(writes[1], '| Name | Value |\n| --- | --- |\n| [site](<https://example.com>) | ![alt](image.png) |');
  assert.equal(parse(writes[0]).children[0].type, "table");
});
test("only used first-effective definitions survive with nested references, escapes and multiline titles", async () => {
  const source = '> | Key | Value |\n> | --- | --- |\n> | **[doc][a\\]b]** | ![picture][image] |\n>\n> [a\\]b]: <https://example.com/a\\>b?a=1&amp;b=2> "line one\n> line two"\n\n[a\\]b]: https://wrong.example\n[image]: image.png "Image title"\n[unused]: https://unused.example';
  const { buttons } = render(source); buttons[0].onclick(); await settle();
  const output = writes[0], originalDefinitions = parse(source).children.flatMap(n => n.type === "blockquote" ? n.children : [n]).filter(n => n.type === "definition");
  const actualDefinitions = parse(output).children.filter(n => n.type === "definition");
  assert.equal(actualDefinitions.length, 2);
  for (const actual of actualDefinitions) {
    const expected = originalDefinitions.find(n => n.identifier === actual.identifier);
    assert.equal(actual.url, expected.url); assert.equal(actual.title, expected.title);
  }
  assert.doesNotMatch(output, /wrong\.example|unused\.example|^>/m);
  assert.match(output, /\*\*\[doc\]/);
});
test("header-only and incomplete rows remain rectangular without dropping extra body cells", async () => {
  const { buttons } = render('| A | B |\n| :--- | ---: |\n| one |\n| two | three | extra |\n\n| Empty |\n| --- |');
  buttons[0].onclick(); buttons[1].onclick(); await settle();
  assert.equal(writes[0], '| A | B |  |\n| :--- | ---: | --- |\n| one |  |  |\n| two | three | extra |');
  assert.equal(writes[1], '| Empty |\n| --- |');
});
test("source reference labels survive Unicode expansion and full, collapsed, shortcut, image and escaped forms", async () => {
  const long = "ß".repeat(500);
  const source = `| A | B | C | D | E |\n| --- | --- | --- | --- | --- |\n| [link][${long}] | [**bold**][] | [shortcut] | ![image][] | [escaped][a\\]b] |\n\n[${long}]: /long "Long"\n[**bold**]: /bold\n[shortcut]: /short\n[image]: /image\n[a\\]b]: /escape`;
  const { buttons } = render(source); buttons[0].onclick(); await settle();
  const tree = parse(writes[0]);
  assert.equal(tree.children.filter(n => n.type === "definition").length, 5);
  assert.deepEqual(tree.children[0].children[1].children.map(c => c.children[0].type), ["linkReference", "linkReference", "linkReference", "imageReference", "linkReference"]);
  assert.match(writes[0], new RegExp(`\\[${long}\\]:`));
});
test("padded rectangle and UTF-8 limits refuse whole copies without clipboard writes", async () => {
  const wide = '| ' + Array(101).fill('x').join(' | ') + ' |';
  const { buttons } = render('| A |\n| --- |\n' + wide + '\n' + Array(99).fill('| x |').join('\n'));
  buttons[0].onclick(); await settle();
  assert.match(buttons[0].title, /10,000 cells after padding/); assert.deepEqual(writes, []);
  const large = render('| A |\n| --- |\n| ' + '雪'.repeat(350_000) + ' |');
  large.buttons[0].onclick(); await settle();
  assert.match(large.buttons[0].title, /1 MiB/); assert.deepEqual(writes, []);
});
test("shared definition size counts in the result without eagerly copying each table", async () => {
  const { buttons } = render('| A |\n| --- |\n| [x][ref] |\n\n| B |\n| --- |\n| [y][ref] |\n\n[ref]: https://example.com "' + '&'.repeat(220_000) + '"');
  assert.equal(buttons.length, 2); assert.deepEqual(writes, []);
  buttons[0].onclick(); await settle();
  assert.match(buttons[0].title, /1 MiB/); assert.equal(buttons[1].title, "Copy table as Markdown"); assert.deepEqual(writes, []);
});
test("hidden, inert, CSS-hidden and retired controls are silent and cannot target a new table", async () => {
  const { root, buttons } = render('| A |\n| --- |\n| original |');
  for (const property of ["hidden", "inert", "visible"]) {
    root[property] = property !== "visible";
    buttons[0].onclick(); await settle();
    assert.deepEqual(writes, []); assert.equal(buttons[0].title, "Copy table as Markdown");
    root[property] = property === "visible";
  }
  assert.equal(renderMarkdown(root, '| A |\n| --- |\n| newer |'), true);
  buttons[0].onclick(); await settle(); assert.deepEqual(writes, []);
  nodes(root).find(node => node.title === "Copy table as Markdown").onclick(); await settle();
  assert.match(writes[0], /newer/); assert.doesNotMatch(writes[0], /original/);
});
