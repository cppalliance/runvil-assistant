import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { answerLinksButton } = await loadSource("transcript/answer-links.ts");
class Element {
  constructor(tag) { this.tag = tag; }
  children = []; parentElement = null; textContent = ""; dataset = {}; attributes = {}; listeners = new Map();
  classList = { toggle() {} }; value = ""; hidden = false;
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  get isConnected() { return document.body.contains(this); }
  checkVisibility() { return !this.hidden; }
  closest() { return null; }
  setAttribute(key, value) { this.attributes[key] = value; }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(node => node !== this); this.parentElement = null; }
  replaceChildren(...nodes) { for (const node of [...this.children]) node.remove(); this.append(...nodes); }
  querySelectorAll(selector) {
    return this.children.flatMap(node => [(selector === "a.web-link" ? node.tag === "a" : selector === "dialog[open]" ? node.open : node.tag === selector) ? node : [], ...node.querySelectorAll(selector)]).flat();
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  addEventListener(name, run) { const items = this.listeners.get(name) ?? []; items.push(run); this.listeners.set(name, items); }
  focus() { document.activeElement = this; }
  scrollIntoView() { this.scrolled = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  click() {
    const event = { stopped: false, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; } };
    for (const run of this.listeners.get("click") ?? []) run(event);
    if (!event.stopped) this.onclick?.();
  }
}
function setup(t) {
  const saved = new Map(["document", "MutationObserver", "HTMLElement", "HTMLButtonElement", "window"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const body = new Element("body"), answer = new Element("div"); body.append(answer);
  const observers = [];
  Object.assign(globalThis, { document: { body, activeElement: null, createElement: tag => new Element(tag),
    createElementNS: (_, tag) => new Element(tag), querySelector: selector => body.querySelector(selector) },
  HTMLElement: Element, HTMLButtonElement: Element, window: { setTimeout: () => 0 },
  MutationObserver: class { constructor(run) { this.run = run; observers.push(this); } observe() {} disconnect() { this.disconnected = true; } } });
  t.after(() => { for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  function link(label, url) { const node = new Element("a"); node.textContent = label; node.dataset.url = url; answer.append(node); return node; }
  function open() { const button = answerLinksButton(answer); body.append(button); button.click(); return { button, dialog: body.querySelector("dialog") }; }
  return { body, answer, link, open, observers };
}
test("captures safe links by label and normalized URL; filters destinations and keeps the first identical occurrence", t => {
  const f = setup(t), first = f.link("Documentation", "https://example.com");
  f.link("Documentation", "https://example.com/"); f.link("Another label", "https://example.com/");
  f.link("Unsafe", "javascript:alert(1)");
  const { button, dialog } = f.open(), input = dialog.querySelector("input");
  assert.equal(document.activeElement, input); assert.equal(dialog.querySelectorAll("li").length, 2);
  input.value = " EXAMPLE.COM "; input.oninput(); assert.equal(dialog.querySelectorAll("li").length, 2);
  input.value = "missing"; input.oninput(); assert.equal(dialog.querySelectorAll("li").length, 0);
  input.value = "Documentation"; input.oninput(); dialog.querySelector("li").querySelector("button").click();
  assert.equal(document.activeElement, first); assert.equal(first.scrolled, true);
  assert.equal(dialog.isConnected, false); assert.equal(f.observers[0].disconnected, true);
  button.click(); assert.equal(f.body.querySelector("dialog").querySelector("input").value, "");
});
test("removed answer or opener retires the dialog without restoring focus into another chat", t => {
  const f = setup(t); f.link("A", "https://example.com/a");
  const { dialog } = f.open(), elsewhere = new Element("input"); f.body.append(elsewhere); elsewhere.focus();
  f.answer.remove(); f.observers[0].run();
  assert.equal(dialog.isConnected, false); assert.equal(document.activeElement, elsewhere);
  assert.equal(f.observers[0].disconnected, true);
});
test("changed anchor never retargets; oversized and excessive link lists are explicit", t => {
  const f = setup(t), anchor = f.link("A", "https://example.com/a");
  const { dialog } = f.open(); anchor.dataset.url = "https://example.com/b";
  dialog.querySelector("li").querySelector("button").click(); assert.equal(dialog.isConnected, false); assert.equal(anchor.scrolled, undefined);
  f.answer.replaceChildren();
  for (let i = 0; i < 501; i++) f.link("Link " + i, "https://example.com/" + i);
  const bounded = f.open().dialog;
  assert.equal(bounded.querySelectorAll("li").length, 500);
  assert.equal(bounded.querySelectorAll("p").find(node => node.textContent.includes("too many links")).hidden, false);
});
test("no safe links yields no action; closing restores the connected opener", t => {
  const f = setup(t); f.link("Unsafe", "file:///private"); assert.equal(answerLinksButton(f.answer), undefined);
  f.link("Safe", "https://example.com/"); const { dialog, button } = f.open();
  dialog.querySelector("header").querySelector("button").click(); assert.equal(document.activeElement, button);
});

test("text budget never truncates an actionable destination and disappearing opener disconnects lifetime observation", t => {
  const f = setup(t); f.link("x".repeat(1024 * 1024), "https://example.com/");
  const { dialog, button } = f.open();
  assert.equal(dialog.querySelectorAll("li").length, 0);
  assert.equal(dialog.querySelectorAll("p").find(node => node.textContent.includes("too many links")).hidden, false);
  const elsewhere = new Element("input"); f.body.append(elsewhere); elsewhere.focus();
  button.remove(); f.observers[0].run();
  assert.equal(dialog.isConnected, false); assert.equal(document.activeElement, elsewhere);
  assert.equal(f.observers[0].disconnected, true);
});

test("close-time replacement cannot focus a different destination", t => {
  const f = setup(t), anchor = f.link("A", "https://example.com/a");
  const { dialog } = f.open();
  dialog.close = () => { dialog.open = false; anchor.dataset.url = "https://example.com/changed"; };
  dialog.querySelector("li").querySelector("button").click();
  assert.equal(anchor.scrolled, undefined);
  assert.notEqual(document.activeElement, anchor);
  assert.equal(dialog.isConnected, false);
});
