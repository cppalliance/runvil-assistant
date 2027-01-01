import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
import { toastSpy } from "../shell/toast-spy.mjs";
const { projectTree } = await loadSource("files/project-tree.ts", { "./toasts": "./shell/toast-spy.mjs" });
class Element {
  children = []; parentElement = null; hidden = false; dataset = {}; listeners = new Map();
  style = { setProperty() {} }; classList = { add() {}, toggle() {} }; scrollTop = 0; clientHeight = 280; clientWidth = 300;
  ariaExpanded = null; tabIndex = -1; isConnected = true; inert = false; cssHidden = false;
  constructor(tag = "div") { this.tag = tag; }
  get firstChild() { return this.children[0] ?? null; }
  get firstElementChild() { return this.children[0] ?? null; }
  get nextElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] ?? null; }
  append(...items) { for (const item of items) this.insertBefore(item, null); }
  insertBefore(item, before) {
    item.remove();
    const index = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(index, 0, item); item.parentElement = this;
  }
  remove() {
    if (!this.parentElement) return;
    for (let parent = this.parentElement; parent; parent = parent.parentElement) {
      if (parent.clampOnRemove) parent.scrollTop = 0;
    }
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
    if (this.contains(document.activeElement)) document.activeElement = null;
  }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  closest(selector) { return (selector === "[inert]" ? this.inert : this.hidden) ? this : this.parentElement?.closest(selector) ?? null; }
  checkVisibility() { return !this.hidden && !this.cssHidden && (!this.parentElement || this.parentElement.checkVisibility()); }
  replaceChildren(...items) { for (const child of [...this.children]) child.remove(); this.append(...items); }
  after(item) { this.parentElement?.append(item); }
  matches() { return false; }
  querySelectorAll(selector) { return this.children.flatMap(child => [child, ...child.querySelectorAll(selector)]).filter(child => selector === 'button[data-path]' ? child.tag === 'button' && child.dataset.path : false); }
  querySelector(selector) { return this.selectors?.get(selector) ?? null; }
  setSelectionRange() {}
  select() {}
  cloneNode() { return new Element(this.tag); }
  setAttribute(name, value) { this[name] = value; }
  getBoundingClientRect() { return { height: this.className === "tree-notice" ? this.noticeHeight ?? 60 : 28 }; }
  addEventListener(name, listener, options = {}) {
    this.listeners.set(name, listener);
    options.signal?.addEventListener("abort", () => this.listeners.delete(name), { once: true });
  }
  focus() {
    if (this.blockFocus) return;
    document.activeElement = this;
    for (let parent = this; parent; parent = parent.parentElement) parent.listeners.get("focusin")?.({ target: this });
  }
}
function fixture(t) {
  const saved = new Map(["document", "window", "Element", "HTMLButtonElement", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame", "toastFixture"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, { Element, HTMLButtonElement: Element, toastFixture: toastSpy(), window: { addEventListener() {} },
    document: { activeElement: null, addEventListener() {}, createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  });
  const root = new Element(), filter = new Element('input'), clear = new Element('button'); filter.value = '';
  root.append(filter, clear); root.selectors = new Map([['input', filter], ['.file-filter button', clear]]);
  const requests = [], opened = [];
  const browser = projectTree(root, path => new Promise((resolve, reject) => requests.push({ path, resolve, reject })), () => () => {}, path => opened.push(path), () => assert.fail('No insertion'));
  const elements = (parent = root) => parent.children.flatMap(child => [child, ...elements(child)]);
  const row = path => elements().find(node => node.role === 'treeitem' && node.dataset.path === path);
  const collapse = elements().find(node => node.ariaLabel === 'Collapse all folders');
  t.after(() => { browser.dispose(); for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; } });
  return { root, filter, browser, collapse, requests, opened, row, elements,
    async reply(entries) { requests.at(-1).resolve(entries); await setImmediate(); },
  };
}
const folder = name => ({ name, directory: true });
const file = name => ({ name, directory: false });

test('collapse closes hidden descendants, preserves loaded cache and focuses the first root without activation', async t => {
  const f = fixture(t); await f.reply([folder('a'), file('z.txt')]);
  f.row('/project/a').onclick(); await f.reply([folder('nested')]);
  f.row('/project/a/nested').onclick(); await f.reply([file('x.txt')]);
  f.row('/project/a').onclick(); // nested remains expanded but hidden
  assert.equal(f.collapse.disabled, false);
  f.collapse.focus(); f.collapse.onclick();
  assert.equal(document.activeElement.dataset.path, '/project/a'); assert.equal(f.collapse.disabled, true);
  assert.deepEqual(f.opened, []); assert.equal(f.requests.length, 3);
  f.row('/project/a').onclick(); assert.equal(f.row('/project/a/nested').ariaExpanded, 'false');
  f.row('/project/a/nested').onclick(); await setImmediate();
  assert.ok(f.row('/project/a/nested/x.txt')); assert.equal(f.requests.length, 3);
});

test('collapse retires pending Reveal, caches its reply without reopening and retries child failure only on explicit reopen', async t => {
  const f = fixture(t); await f.reply([folder('a')]);
  const revealing = f.browser.reveal('/project/a/x.txt'); await setImmediate();
  assert.equal(f.requests.length, 2); f.collapse.onclick(); await f.reply([file('x.txt')]); await revealing;
  assert.equal(f.row('/project/a').ariaExpanded, 'false'); assert.equal(f.row('/project/a/x.txt'), undefined);
  f.row('/project/a').onclick(); await setImmediate(); assert.equal(f.requests.length, 2);
  f.browser.dispose();
});

test('failed pending folder stays collapsed, reopens with one explicit retry and a disabled root action never fetches', async t => {
  const f = fixture(t); await f.reply([folder('a')]); f.row('/project/a').onclick(); f.collapse.onclick();
  f.requests.at(-1).reject(new Error('Unavailable')); await setImmediate();
  assert.equal(f.row('/project/a').ariaExpanded, 'false'); f.collapse.onclick(); assert.equal(f.requests.length, 2);
  f.row('/project/a').onclick(); assert.equal(f.requests.length, 3); await f.reply([file('x')]);
  assert.ok(f.row('/project/a/x'));
});

test('filter, hidden/inert/disposed contexts and repeated/composing keys preserve expansion', async t => {
  const f = fixture(t); await f.reply([folder('a')]); f.row('/project/a').onclick(); await f.reply([file('x')]);
  for (const key of ['Enter', ' ']) for (const flags of [{ repeat: true }, { isComposing: true }]) {
    const event = { key, ...flags, preventDefault() { this.prevented = true; } }; f.collapse.onkeydown(event); assert.equal(event.prevented, true);
  }
  for (const state of ['hidden', 'inert', 'cssHidden']) { f.root[state] = true; f.collapse.onclick(); f.root[state] = false; assert.equal(f.row('/project/a').ariaExpanded, 'true'); }
  f.filter.value = 'x'; f.filter.listeners.get('input')(); assert.equal(f.collapse.hidden, true); f.collapse.onclick();
  f.filter.value = ''; f.filter.listeners.get('input')(); assert.equal(f.collapse.hidden, false); assert.equal(f.row('/project/a').ariaExpanded, 'true');
  const stale = f.collapse.onclick; f.browser.dispose(); stale(); assert.equal(f.requests.length, 2);
});
