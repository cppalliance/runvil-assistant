import { toastSpy } from "./toast-spy.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
const { webDestination, webLink, webLinks } = await loadSource("shell/web-links.ts");
const { renderMarkdown } = await loadSource("transcript/markdown.ts");

class Node {
  constructor(tag = "text", text = "") { this.tag = tag; this.value = text; }
  children = []; dataset = {}; style = {}; attrs = new Map(); listeners = new Map(); className = ""; hidden = false;
  classList = { add: () => {}, remove: () => {} };
  get textContent() { return this.value + this.children.map(child => child.textContent).join(""); }
  set textContent(value) { this.value = value; this.children = []; }
  get isConnected() { return document.body.contains(this); }
  append(...nodes) {
    for (let node of nodes) {
      if (typeof node === "string") node = new Node("text", node);
      if (node.tag === "fragment") { this.append(...[...node.children]); continue; }
      node.remove(); node.parentElement = this; this.children.push(node);
    }
  }
  replaceChildren(...nodes) { for (const child of this.children) child.parentElement = undefined; this.children = []; this.value = ""; this.append(...nodes); }
  remove() { if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = undefined; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  closest(selector) { return selector === "a.web-link" && this.tag === "a" && this.className === "web-link" ? this : this.parentElement?.closest(selector); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  removeAttribute(key) { this.attrs.delete(key); }
  getAttribute(key) { return this.attrs.get(key) ?? null; }
  addEventListener(type, run) { const list = this.listeners.get(type) ?? []; list.push(run); this.listeners.set(type, list); }
  emit(type, event) { for (const run of this.listeners.get(type) ?? []) run(event); }
  focus() { document.activeElement = this; }
  matches(selector) { return selector === ":popover-open" && this.open; }
  showPopover() { this.open = true; }
  hidePopover() { this.onbeforetoggle?.({ newState: "closed" }); this.open = false; }
  getBoundingClientRect() { return { left: 10, bottom: 25 }; }
  offsetWidth = 120; offsetHeight = 70;
}
class Button extends Node { constructor() { super("button"); } }
class Anchor extends Node { constructor() { super("a"); } }
class Mouse {
  constructor(target, properties = {}) { Object.assign(this, { target, button: 0, clientX: 10, clientY: 20, defaultPrevented: false }, properties); }
  preventDefault() { this.defaultPrevented = true; }
}
function fixture(t) {
  const names = ["document", "window", "Element", "HTMLElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLOListElement", "MouseEvent", "innerWidth", "innerHeight"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const calls = [], copies = [];
  const events = new Node();
  let handler = () => Promise.resolve();
  Object.assign(globalThis, {
    Element: Node, HTMLElement: Node, HTMLButtonElement: Button, HTMLAnchorElement: Anchor, HTMLOListElement: class extends Node {}, MouseEvent: Mouse,
    innerWidth: 1121, innerHeight: 758,
    window: { addEventListener: events.addEventListener.bind(events), getSelection: () => null,
      __TAURI_INTERNALS__: { invoke(command, args) { calls.push({ command, args }); return handler(); } } },
    document: { addEventListener: events.addEventListener.bind(events), body: new Node("body"),
      createElement: tag => tag === "button" ? new Button() : tag === "a" ? new Anchor() : new Node(tag), createDocumentFragment: () => new Node("fragment") },
  });
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  const root = new Node("main"); document.body.append(root);
  const { toasts, notice } = toastSpy();
  const dismiss = webLinks(root, async url => { copies.push(url); }, toasts);
  const menu = document.body.children.find(node => node.role === "menu");
  const button = webLink("https://example.com/docs?q=one#part"); button.textContent = "Documentation"; root.append(button);
  return { root, button, notice, menu, calls, copies, dismiss, events, handler(run) { handler = run; },
    click(node = button, properties) { root.emit("click", new Mouse(node, properties)); },
  };
}

test("only explicit absolute HTTP/S destinations become browser actions", () => {
  assert.equal(webDestination("HTTPS://EXAMPLE.com/docs?q=one#part"), "https://example.com/docs?q=one#part");
  assert.equal(webDestination("http://127.0.0.1:1234/owned-fixture"), "http://127.0.0.1:1234/owned-fixture");
  for (const value of ["javascript:alert(1)", "file:///project/a", "data:text/html,hi", "mailto:a@example.com", "//example.com",
    "/project/readme", "https://", "https://name:secret@example.com", "https://name@example.com", " https://example.com",
    "https://exam\nple.com", "https://example.com/\u202Etxt", "https://example.com/" + "x".repeat(8192)]) {
    assert.equal(webDestination(value), undefined, value.slice(0, 80));
  }
});

test("pointer selection never opens a link and cancel or chat changes end only the owned gesture", async t => {
  const { button, root, calls, events, click, dismiss } = fixture(t);
  const pointer = (kind, properties = {}) => events.emit(kind, new Mouse(button, { pointerId: 7, ...properties }));
  pointer("pointerdown");
  pointer("pointermove", { clientX: 40 });
  pointer("pointerup", { clientX: 40 });
  click();
  assert.equal(calls.length, 0, "A moved pointer never opens even if selection is empty");
  pointer("pointerdown");
  pointer("pointermove", { clientX: 40 });
  pointer("pointercancel");
  root.emit("keydown", new Mouse(button, { key: "Enter" }));
  await setImmediate();
  assert.equal(calls.length, 1, "Keyboard activation remains independent after cancellation");
  pointer("pointerdown");
  pointer("pointermove", { clientX: 40 });
  dismiss();
  pointer("pointerdown");
  pointer("pointermove", { pointerId: 9, clientX: 40 });
  pointer("pointerup");
  click();
  await setImmediate();
  assert.equal(calls.length, 2, "A new click ignores another pointer and a dismissed old gesture");
});

test("answer Markdown resolves inline and reference links without resources, HTML or progress-link actions", t => {
  const { root, calls } = fixture(t);
  const source = "[Inline **docs**](https://example.com/docs) and [Reference][ref].\n\n"
    + "[ref]: https://example.com/first\n[ref]: https://example.com/ignored\n\n"
    + "[Unsafe](javascript:alert) ![Image](https://example.com/image.png) <script>bad()</script>";
  assert.equal(renderMarkdown(root, source, { links: true }), true);
  const nodes = node => [node, ...node.children.flatMap(nodes)];
  const rendered = nodes(root);
  assert.deepEqual(rendered.filter(node => node.className === "web-link").map(node => [node.textContent, node.dataset.url]),
    [["Inline docs", "https://example.com/docs"], ["Reference", "https://example.com/first"]]);
  assert.equal(rendered.some(node => ["img", "iframe", "script"].includes(node.tag) || node.attrs.has("href")), false);
  assert.match(root.textContent, /https:\/\/example.com\/first/);
  assert.match(root.textContent, /<script>bad\(\)<\/script>/);
  assert.deepEqual(calls, []);
  renderMarkdown(root, source);
  assert.equal(nodes(root).some(node => node.className === "web-link"), false);
});

test("Open is explicit, suppresses duplicate in-flight requests and makes failure safely retryable", async t => {
  const { button, notice, calls, click, handler } = fixture(t);
  let reject;
  handler(() => new Promise((_, fail) => { reject = fail; }));
  assert.deepEqual(calls, []);
  click(); click();
  assert.deepEqual(calls, [{ command: "plugin:opener|open_url", args: { url: button.dataset.url } }]);
  assert.equal(button.getAttribute("aria-busy"), "true");
  reject(Error("private operating-system detail"));
  await setImmediate();
  assert.equal(button.getAttribute("aria-busy"), null);
  assert.equal(notice.hidden, false);
  assert.doesNotMatch(notice.textContent, /private operating-system detail/);
  handler(() => Promise.resolve());
  notice.children.find(node => node.textContent === "Retry opening link").onclick();
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.equal(notice.hidden, true);
});

test("keyboard Copy, modifier/IME guards and stale menu or failed open preserve the current chat", async t => {
  const { root, button, notice, menu, calls, copies, click, handler, dismiss } = fixture(t);
  for (const properties of [{ repeat: true }, { isComposing: true }, { ctrlKey: true }]) {
    const event = new Mouse(button, { key: "Enter", ...properties });
    root.emit("keydown", event);
    assert.equal(event.defaultPrevented, true);
  }
  click(button, { ctrlKey: true });
  root.emit("keydown", new Mouse(button, { key: "Enter", defaultPrevented: true }));
  root.emit("keydown", new Mouse(button, { key: "F10", shiftKey: true, defaultPrevented: true }));
  assert.equal(menu.open, undefined, "An earlier keyboard owner retains control");
  assert.deepEqual(calls, []);
  window.getSelection = () => ({ isCollapsed: false, rangeCount: 1, getRangeAt: () => ({ intersectsNode: node => node === button }) });
  click();
  assert.deepEqual(calls, [], "Selecting text through a link never opens it");
  window.getSelection = () => null;
  root.emit("keydown", new Mouse(button, { key: "F10", shiftKey: true }));
  assert.equal(menu.open, true);
  menu.children.find(node => node.textContent === "Copy link").onclick();
  assert.deepEqual(copies, [button.dataset.url]);
  root.emit("contextmenu", new Mouse(button));
  button.remove();
  menu.children.find(node => node.textContent === "Open in browser").onclick();
  assert.deepEqual(calls, []);
  root.append(button);
  let reject;
  handler(() => new Promise((_, fail) => { reject = fail; }));
  click();
  dismiss();
  reject(Error("late failure"));
  await setImmediate();
  assert.equal(notice.hidden, true);
});
