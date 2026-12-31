import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { modelCatalog } = await loadSource("models/model-catalog.ts");
class Nodes extends Array { item(index) { return this[index] ?? null; } }
class Node {
  children = new Nodes(); attrs = new Map(); value = ""; hidden = false;
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Nodes(...nodes); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  removeAttribute(key) { this.attrs.delete(key); }
  focus() {} scrollIntoView() {}
}

function setup(t) {
  const originalDocument = globalThis.document, originalOption = globalThis.Option;
  globalThis.document = { createElement: () => new Node() };
  globalThis.Option = class { constructor(text, value) { this.text = text; this.value = value; } };
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
    if (originalOption === undefined) delete globalThis.Option; else globalThis.Option = originalOption;
  });
  const nodes = Object.fromEntries(["#catalog", "select", "#load-models", "#catalog-status",
    "#browse-models", "#find-model", "#model-results", "#no-models"].map(key => [key, new Node()]));
  const provider = nodes.select;
  provider.replaceChildren = (...options) => { provider.options = options; provider.value = options[0]?.value ?? ""; };
  const listeners = {};
  const picker = { open: true, querySelector: key => nodes[key], addEventListener: (type, run) => { listeners[type] = run; } };
  const sent = [], chosen = [];
  const catalog = modelCatalog(picker, command => { sent.push(command); return true; }, model => chosen.push(model));
  catalog.configure(["first", "second"]);
  const load = () => { nodes["#load-models"].onclick(); return sent.at(-1).id; };
  const titles = () => nodes["#model-results"].children.map(row => row.textContent);
  return { catalog, nodes, provider, picker, listeners, sent, chosen, load, titles };
}

test("reopening and switching providers reuse only their own last successful model lists", t => {
  const { catalog, nodes, provider, picker, listeners, sent, chosen, load, titles } = setup(t);
  catalog.receive(load(), { "first/one": 8192, "first/two": null });
  assert.deepEqual([...titles()], ["first/one", "first/two"]);
  assert.equal(nodes["#model-results"].children[0].children[0].textContent, (8192).toLocaleString() + " token context");
  picker.open = false; listeners.close();
  catalog.prefer("first/one"); picker.open = true;
  assert.equal(nodes["#browse-models"].hidden, false);
  assert.equal(sent.length, 1);
  nodes["#find-model"].value = "TWO"; nodes["#find-model"].oninput();
  nodes["#find-model"].onkeydown({ key: "Enter", preventDefault() {} });
  assert.deepEqual(chosen, ["first/two"]);

  provider.value = "second"; provider.onchange();
  assert.equal(nodes["#browse-models"].hidden, true);
  catalog.receive(load(), { "second/chat": 16384 });
  catalog.prefer("first/two");
  assert.deepEqual([...titles()], ["first/one", "first/two"]);
  provider.value = "second"; provider.onchange();
  assert.deepEqual([...titles()], ["second/chat"]);
  assert.deepEqual(catalog.selectors(), ["first/one", "first/two", "second/chat"]);
});

test("failed refresh retains labeled choices until successful retry, while cancellation ignores late results", t => {
  const { catalog, nodes, picker, listeners, sent, load, titles } = setup(t);
  catalog.receive(load(), { "first/old": 8192 });
  catalog.receive(load(), null);
  assert.equal(nodes["#browse-models"].hidden, false);
  assert.match(nodes["#catalog-status"].textContent, /last loaded list/);
  picker.open = false; listeners.close(); catalog.prefer("first/old"); picker.open = true;
  assert.equal(nodes["#catalog-status"].hidden, false);
  const canceled = load();
  assert.equal(nodes["#browse-models"].hidden, true);
  picker.open = false; listeners.close();
  assert.equal(sent.at(-1).kind, "cancelBrowse");
  catalog.prefer("first/old"); picker.open = true;
  catalog.receive(canceled, { "first/obsolete": null });
  assert.deepEqual([...titles()], ["first/old"]);
  catalog.receive(load(), { "first/new": 32000 });
  assert.deepEqual([...titles()], ["first/new"]);
  assert.equal(nodes["#catalog-status"].hidden, true);
  catalog.configure(null);
  catalog.configure(["first", "second"]);
  catalog.prefer("first/new");
  assert.deepEqual([...titles()], ["first/new"]);
  catalog.configure(["second"]);
  assert.deepEqual(catalog.selectors(), []);
  assert.equal(nodes["#browse-models"].hidden, true);
});
