import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { answerSectionsButton } = await loadSource("transcript/answer-sections.ts");
class Element {
  constructor(tag) { this.tag = tag; this.tagName = tag.toUpperCase(); }
  get firstChild() { return this.children[0] ?? null; }
  get childElementCount() { return this.children.length; }
  getAttribute(key) { return this.attributes[key] ?? null; }
  removeAttribute(key) { delete this.attributes[key]; }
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
    return this.children.flatMap(node => [(selector === "a.web-link" ? node.tag === "a" : selector === "dialog[open]" ? node.open : (selector === "*" || node.tag === selector)) ? node : [], ...node.querySelectorAll(selector)]).flat();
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
  const saved = new Map(["document", "MutationObserver", "HTMLElement", "HTMLButtonElement", "window", "NodeFilter"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const body = new Element("body"), answer = new Element("div"); body.append(answer);
  const observers = [];
  Object.assign(globalThis, { document: { body, activeElement: null, addEventListener() {}, createElement: tag => new Element(tag),
    createTreeWalker(root) { const nodes = root.querySelectorAll("*"); let i = 0; return { nextNode: () => nodes[i++] }; }, createElementNS: (_, tag) => new Element(tag), querySelector: selector => body.querySelector(selector) },
  NodeFilter: { SHOW_ELEMENT: 1 }, HTMLElement: Element, HTMLButtonElement: Element, window: { setTimeout: () => 0, addEventListener() {} },
  MutationObserver: class { constructor(run) { this.run = run; observers.push(this); } observe() {} takeRecords() { return []; } disconnect() { this.disconnected = true; } } });
  t.after(() => { for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  function link(label, tag = "h2") { const node = new Element(tag); node.textContent = label; answer.append(node); return node; }
  function open() { const button = answerSectionsButton(answer); body.append(button); button.click(); return { button, dialog: body.querySelector("dialog") }; }
  return { body, answer, link, open, observers };
}

test("duplicates preserve exact identity and temporary tabindex", t => {
  const f = setup(t), first = f.link("Repeated"), second = f.link("Repeated");
  const { button, dialog } = f.open(), input = dialog.querySelector("input");
  assert.equal(document.activeElement, input); assert.equal(dialog.querySelectorAll("li").length, 2);
  dialog.querySelectorAll("li")[1].querySelector("button").click();
  assert.equal(document.activeElement, second); assert.equal(first.scrolled, undefined); assert.equal(second.getAttribute("tabindex"), "-1");
  for (const run of second.listeners.get("blur")) run(); assert.equal(second.getAttribute("tabindex"), null);
  button.click(); const fresh = f.body.querySelector("dialog"); assert.notEqual(fresh.querySelector("input"), input);
  fresh.querySelector("header").querySelector("button").click(); assert.equal(document.activeElement, button);
});
test("changed headings retire chooser; removed answers never steal focus", t => {
  const f = setup(t), heading = f.link("A"); f.link("B"); const { button, dialog } = f.open();
  heading.textContent = "Changed"; f.observers[0].run([{ target: heading }]);
  assert.equal(dialog.isConnected, false); assert.equal(document.activeElement, button);
  button.click(); const elsewhere = new Element("input"); f.body.append(elsewhere); elsewhere.focus();
  f.answer.remove(); f.observers[1].run([]); assert.equal(document.activeElement, elsewhere);
});
test("list limits differ from label truncation and filtering only searches displayed labels", t => {
  const f = setup(t); f.link("a".repeat(256) + "hidden suffix");
  for (let i = 0; i < 201; i++) f.link("Section " + i, i % 2 ? "h3" : "h2");
  const { dialog } = f.open(); assert.equal(dialog.querySelectorAll("li").length, 200);
  const messages = dialog.querySelectorAll("p");
  assert.equal(messages.find(node => node.textContent.startsWith("Incomplete list")).hidden, false);
  assert.equal(messages.find(node => node.textContent.startsWith("Long heading")).hidden, false);
  const input = dialog.querySelector("input"); input.value = "hidden suffix"; input.oninput(); assert.equal(dialog.querySelectorAll("li").length, 0);
});
test("cleanup preserves a newer tabindex and old toolbar cannot navigate replacement render", t => {
  const f = setup(t); f.link("A"); const heading = f.link("B");
  const { button, dialog } = f.open(); heading.focus = () => { document.activeElement = heading; heading.setAttribute("tabindex", "3"); };
  dialog.querySelectorAll("li")[1].querySelector("button").click(); assert.equal(heading.getAttribute("tabindex"), "3");
  for (const run of heading.listeners.get("blur")) run(); assert.equal(heading.getAttribute("tabindex"), "3");
  heading.setAttribute("tabindex", "0"); heading.focus = () => { document.activeElement = heading; };
  button.click(); f.body.querySelector("dialog").querySelectorAll("li")[1].querySelector("button").click();
  assert.equal(heading.getAttribute("tabindex"), "0");
  f.answer.replaceChildren(); f.link("New A"); f.link("New B"); button.click(); assert.equal(f.body.querySelector("dialog"), undefined);
});
test("single or empty headings have no chooser", t => {
  const f = setup(t); f.link(" "); f.link("Only"); assert.equal(answerSectionsButton(f.answer), undefined);
});

test("Escape from a populated search closes while composition remains protected", t => {
  const f = setup(t); f.link("A"); f.link("B"); const { dialog, button } = f.open();
  const input = dialog.querySelector("input"); input.value = "A";
  const key = () => { for (const run of dialog.listeners.get("keydown")) run({ key: "Escape", target: input, preventDefault() {}, stopImmediatePropagation() {} }); };
  for (const run of dialog.listeners.get("compositionstart")) run(); key(); assert.equal(dialog.open, true);
  for (const run of dialog.listeners.get("compositionend")) run(); key(); assert.equal(dialog.isConnected, false);
  assert.equal(document.activeElement, button);
});

test("close-time mutation never focuses or scrolls a stale heading", t => {
  const f = setup(t); f.link("A"); const heading = f.link("B");
  const { dialog } = f.open(); let records = [];
  f.observers[0].takeRecords = () => { const pending = records; records = []; return pending; };
  dialog.close = () => { dialog.open = false; heading.textContent = "New meaning"; records.push({ target: heading }); };
  dialog.querySelectorAll("li")[1].querySelector("button").click();
  assert.notEqual(document.activeElement, heading); assert.equal(heading.scrolled, undefined);
  assert.equal(f.observers[0].disconnected, true); assert.equal(dialog.isConnected, false);
});
