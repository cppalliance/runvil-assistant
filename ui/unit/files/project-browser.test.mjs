import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
import { toastSpy } from "../shell/toast-spy.mjs";

const { projectBrowser } = await loadSource("files/project-browser.ts", { "./toasts": "./shell/toast-spy.mjs" });

class Element {
  children = []; selectors = new Map(); hidden = false; inert = false; dataset = {}; value = ""; text = "";
  classList = { add() {}, toggle() {} }; style = { setProperty() {} }; clientHeight = 0; scrollTop = 0;
  constructor(tag = "div") { this.tag = tag; }
  get nextElementSibling() { return this.parent?.children[this.parent.children.indexOf(this) + 1] ?? null; }
  insertBefore(item, before) {
    item.remove();
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, item);
    item.parent = this;
  }
  get isConnected() { return this.connected || !!this.parent?.isConnected; }
  get firstChild() { return this.children[0]; }
  get firstElementChild() { return this.children.find(child => child.tag !== "text"); }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
  set textContent(value) { this.replaceChildren(); this.text = value; }
  append(...items) {
    for (const item of items) {
      const child = typeof item === "string" ? Object.assign(new Element("text"), { text: item }) : item;
      child.remove(); this.children.push(child); child.parent = this;
    }
  }
  after(item) { this.parent?.append(item); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = undefined; }
  replaceChildren(...items) { for (const child of this.children) child.parent = undefined; this.children = []; this.text = ""; this.append(...items); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  checkVisibility() { return this.isConnected && !this.hidden && (!this.parent || this.parent.checkVisibility()); }
  closest(selector) {
    assert.ok(selector === "[inert]" || selector === "[hidden]");
    return (selector === "[inert]" ? this.inert : this.hidden) ? this : this.parent?.closest(selector);
  }
  querySelector(selector) { return this.selectors.get(selector) ?? this.children.find(child => child.tag === selector); }
  querySelectorAll() { return []; }
  matches() { return false; }
  addEventListener() {}
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  focus() { document.activeElement = this; }
}

function fixture(t) {
  const saved = new Map(["document", "toastFixture", "ResizeObserver"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const body = new Element(); body.connected = true;
  globalThis.document = { activeElement: null, addEventListener() {}, createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag), createDocumentFragment: () => new Element() };
  globalThis.toastFixture = toastSpy();
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const panel = new Element(), title = new Element(), tree = new Element(), status = new Element();
  const content = new Element(), elsewhere = new Element();
  body.append(panel, elsewhere); panel.append(title, tree, status, content);
  for (const [selector, element] of [["#reveal-in-tree", new Element("button")], ["#file-placeholder", new Element()]]) {
    panel.append(element); panel.selectors.set(selector, element);
  }
  panel.selectors.set("#project-files", tree); panel.selectors.set("#file-loading", status);
  tree.selectors.set("input", new Element("input")); tree.selectors.set(".file-filter button", new Element("button"));
  const reads = [], opened = [], rendered = [];
  let selected = "one", canceled = 0;
  const browser = projectBrowser(panel, title, {
    files: {
      list: async () => [],
      preview(project, path) { return new Promise((resolve, reject) => { reads.push({ project, path, resolve, reject }); }); },
      cancel() { canceled++; },
    },
    project: () => selected, search: () => () => () => {}, addToChat() { assert.fail("Retry must not share a file"); },
  }, {
    showFile(file, path) { rendered.push({ file, path }); }, showImage() {}, content: () => content, onBrowse() {},
    open(project, path) { opened.push({ project, path }); browser.start(project, path); },
  });
  t.after(() => {
    browser.release();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  });
  return { browser, panel, status, content, elsewhere, reads, opened, rendered, canceled: () => canceled,
    select: project => { selected = project; },
    retry: () => status.children.find(child => child.tag === "button"),
    async fail(message = "Read failed") { reads.at(-1).reject(new Error(message)); await setImmediate(); },
  };
}

test("one explicit retry per failed attempt uses the exact project/path and hands focus through Loading", async t => {
  const f = fixture(t); f.browser.start("one", "/project/a.txt"); await f.fail();
  const retry = f.retry(); assert.equal(retry.textContent, "Retry preview");
  assert.equal(document.activeElement, f.status);
  for (const key of ["Enter", " "]) {
    for (const fields of [{ repeat: true }, { isComposing: true }]) {
      const event = { key, ...fields, preventDefault() { this.defaultPrevented = true; } };
      retry.onkeydown(event); assert.equal(event.defaultPrevented, true);
    }
    const event = { key, preventDefault() { this.defaultPrevented = true; } };
    retry.onkeydown(event); assert.equal(event.defaultPrevented, undefined);
  }
  retry.focus(); const stale = retry.onclick; stale(); stale();
  assert.deepEqual(f.opened, [{ project: "one", path: "/project/a.txt" }]);
  assert.equal(f.reads.length, 2); assert.equal(document.activeElement, f.status);
  assert.equal(f.status.textContent, "Loading…"); assert.equal(retry.isConnected, false);
  await f.fail("Still unavailable"); const again = f.retry(); assert.notEqual(again, retry);
  assert.equal(document.activeElement, f.status); stale(); assert.equal(f.reads.length, 2);
  again.focus(); again.onclick();
  f.reads.at(-1).resolve({ kind: "text", text: "Recovered" }); await setImmediate();
  assert.deepEqual(f.rendered.at(-1), { file: { name: "a.txt", text: "Recovered" }, path: "/project/a.txt" });
  assert.equal(document.activeElement, f.content); assert.equal(f.status.hidden, true);
});

test("hiding suspends the same offer, full-view preserves it, and hidden/inert/detached buttons cannot retry", async t => {
  const f = fixture(t); f.browser.start("one", "/project/a.txt"); await f.fail();
  const retry = f.retry();
  f.panel.hidden = true; retry.onclick(); assert.equal(f.reads.length, 1);
  f.panel.hidden = false; f.panel.inert = true; retry.onclick(); assert.equal(f.reads.length, 1);
  f.panel.inert = false; f.panel.dataset.fullView = "";
  retry.onclick(); assert.equal(f.reads.length, 2);
  await f.fail(); const detached = f.retry(); detached.remove(); detached.onclick();
  assert.equal(f.reads.length, 2);
});

test("same-path replacement, another preview, snapshots, project changes and release permanently retire offers", async t => {
  const f = fixture(t);
  for (const replace of [
    () => f.browser.start("one", "/project/a.txt"),
    () => f.browser.start("one", "/project/b.txt"),
    () => f.browser.start("one"),
    () => { f.select("two"); },
    () => f.browser.release(),
  ]) {
    f.select("one"); f.browser.start("one", "/project/a.txt"); await f.fail();
    const stale = f.retry().onclick; replace();
    const count = f.reads.length; stale(); assert.equal(f.reads.length, count);
    f.browser.release(); f.select("one"); f.browser.start("one", "/project/a.txt"); await f.fail();
    stale(); assert.equal(f.reads.length, count + 1, "Returning to the same project/path cannot revive a retired offer");
  }
  assert.deepEqual(f.opened, []);
});

test("a superseded retry result cannot replace another preview and success respects newer focus", async t => {
  const f = fixture(t); f.browser.start("one", "/project/a.txt"); await f.fail(); f.retry().onclick();
  const retry = f.reads.at(-1);
  f.browser.start("one", "/project/b.txt");
  retry.resolve({ kind: "text", text: "Stale a" }); await setImmediate();
  assert.equal(f.rendered.at(-1).file, undefined); assert.equal(f.status.textContent, "Loading…");
  f.elsewhere.focus(); f.reads.at(-1).resolve({ kind: "text", text: "Current b" }); await setImmediate();
  assert.equal(f.rendered.at(-1).file.text, "Current b"); assert.equal(document.activeElement, f.elsewhere);
});
