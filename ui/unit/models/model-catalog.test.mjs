import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { modelCatalog } = await loadSource("models/model-catalog.ts");
class Nodes extends Array { item(index) { return this[index] ?? null; } }
class Node {
  children = new Nodes(); attrs = new Map(); value = ""; hidden = false; textContent = "";
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Nodes(...nodes); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  removeAttribute(key) { this.attrs.delete(key); }
  scrollIntoView() {}
}
function setup(t) {
  const names = ["document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement"];
  const prior = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const nodes = Object.fromEntries(["find-model", "model-results", "no-models", "catalog-status", "catalog-errors", "load-models"].map(id => [id, new Node()]));
  nodes["model-results"].id = "models";
  Object.assign(globalThis, { document: { getElementById: id => nodes[id], createElement: () => new Node() }, HTMLElement: Node, HTMLInputElement: Node, HTMLButtonElement: Node });
  t.after(() => names.forEach((name, i) => { if (prior[i]) Object.defineProperty(globalThis, name, prior[i]); else delete globalThis[name]; }));
  const sent = [], chosen = [], listeners = {};
  const picker = { open: true, matches() { return this.open; }, addEventListener(type, run) { listeners[type] = run; } };
  const catalog = modelCatalog(picker, command => { sent.push(command); return true; }, selector => chosen.push(selector));
  catalog.configure(["first", "second"]);
  const open = () => { picker.open = true; catalog.open(new Map()); };
  const close = () => { picker.open = false; listeners.beforetoggle({ newState: "closed" }); };
  const titles = () => [...nodes["model-results"].children].map(node => node.textContent);
  return { catalog, nodes, picker, sent, chosen, open, close, titles };
}
test("unified discovery is sequential and preserves the searched exact selection as providers arrive", t => {
  const f = setup(t); f.catalog.open(new Map([["first/one", "default"]]));
  assert.equal(f.sent.length, 1); assert.equal(f.sent[0].provider, "first");
  f.catalog.receive(f.sent.at(-1).id, { "first/one": 8192, "first/two": null });
  assert.equal(f.sent.at(-1).provider, "second");
  assert.match(f.nodes["model-results"].children[0].children[0].textContent, /^default · first ·/);
  const input = f.nodes["find-model"];
  input.value = "two"; input.oninput();
  f.catalog.receive(f.sent.at(-1).id, { "second/two": 32000 });
  assert.equal(input.value, "two");
  input.onkeydown({ key: "Enter", preventDefault() {} });
  assert.deepEqual(f.chosen, ["first/two"]);
  f.close(); const count = f.sent.length; f.open(); assert.equal(f.sent.length, count);
  assert.deepEqual(f.titles(), ["first/one", "first/two", "second/two"]);
});
test("failure retains completed providers, retry is explicit, cancellation rejects late replies, Ready clears host cache", t => {
  const f = setup(t); f.open();
  f.catalog.receive(f.sent.at(-1).id, { "first/old": null });
  f.catalog.receive(f.sent.at(-1).id, null);
  assert.deepEqual(f.titles(), ["first/old"]);
  const retry = f.nodes["catalog-errors"].children[0].children[1];
  assert.equal(retry.textContent, "Retry second"); retry.onclick();
  const stale = f.sent.at(-1).id; f.close(); assert.equal(f.sent.at(-1).kind, "cancelBrowse");
  f.open(); f.catalog.receive(stale, { "second/stale": null });
  assert.deepEqual(f.titles(), ["first/old"]);
  f.catalog.configure(["first"]); assert.deepEqual(f.catalog.selectors(), []);
});
