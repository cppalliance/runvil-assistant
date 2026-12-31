import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
const { archivedChats } = await loadSource("chats/archived-chats.ts");

class Element {
  constructor(tag = "div") { this.tag = tag; }
  children = []; listeners = new Map(); dataset = {}; value = ""; hidden = false; disabled = false;
  get firstChild() { return this.children[0]; }
  get isConnected() { return document.body.contains(this); }
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  insertBefore(node, before) { node.remove(); const index = this.children.indexOf(before); node.parentElement = this;
    this.children.splice(index < 0 ? this.children.length : index, 0, node); }
  remove() { const index = this.parentElement?.children.indexOf(this); if (index >= 0) this.parentElement.children.splice(index, 1); this.parentElement = null; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [...(child.tag === selector || selector === "dialog[open]" && child.tag === "dialog" && child.open ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  setAttribute() {}
  focus() { if (!this.disabled) document.activeElement = this; }
  addEventListener(type, run) { this.listeners.set(type, run); }
  event(type, fields = {}) {
    const event = { key: "", prevented: false, stopped: false, target: this,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...fields };
    this.listeners.get(type)?.(event); if (!event.stopped) this["on" + type]?.(event); return event;
  }
}
class Button extends Element { constructor() { super("button"); } click() { if (!this.disabled) this.onclick?.(); } }
class Dialog extends Element {
  constructor() { super("dialog"); } open = false;
  showModal() { this.open = true; } close() { this.open = false; this.onclose?.(); }
}

function fixture(t) {
  const names = ["HTMLElement", "HTMLButtonElement", "document"];
  const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const body = new Element(), doc = new Element();
  doc.body = body; doc.querySelector = selector => body.querySelector(selector);
  doc.createElement = tag => tag === "dialog" ? new Dialog() : tag === "button" ? new Button() : new Element(tag);
  Object.assign(globalThis, { HTMLElement: Element, HTMLButtonElement: Button, document: doc });
  t.after(() => { for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  const fallback = new Element("textarea"); body.append(fallback); fallback.focus();
  const state = { entries: [{ id: "a", title: "Deploy API" }, { id: "b", title: "設計 UI" }], status: "", retries: 0 };
  const requested = [], selected = [];
  const view = archivedChats({
    entries: () => state.entries, storageStatus: () => state.status, retryStorage: () => state.retries++, fallback,
    select: id => selected.push(id),
    restore: id => new Promise((resolve, reject) => requested.push({ id, resolve, reject })),
  });
  body.append(view.trigger);
  const dialog = body.querySelector("dialog"), query = dialog.querySelector("input"), rows = dialog.querySelector("ul");
  const buttons = () => rows.querySelectorAll("button");
  return { view, state, requested, selected, dialog, query, rows, buttons, fallback,
    search(text) { query.value = text; query.oninput(); },
    key(key, fields = {}) { return dialog.event("keydown", { key, target: document.activeElement, ...fields }); },
  };
}

test("archive picker searches titles without restoring implicitly and guards composition and held Enter", async t => {
  const f = fixture(t); f.view.open();
  assert.equal(document.activeElement, f.query);
  f.search(" 設計 "); assert.equal(f.buttons().length, 1);
  f.key("Enter"); assert.equal(f.requested.length, 0);
  f.query.event("compositionstart"); f.key("ArrowDown"); f.key("Escape");
  assert.equal(document.activeElement, f.query); assert.equal(f.dialog.open, true);
  f.query.event("compositionend"); f.key("ArrowDown");
  assert.equal(document.activeElement, f.buttons()[0]);
  f.key("Enter", { repeat: true }); f.key("Enter", { ctrlKey: true }); assert.equal(f.requested.length, 0);
  f.key("Enter"); assert.equal(f.requested[0].id, "b"); assert.deepEqual(f.selected, []);
  f.state.entries.pop(); f.requested[0].resolve(null); await setImmediate();
  assert.equal(f.dialog.open, false); assert.deepEqual(f.selected, ["b"]);
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, true);
});

test("closing or reopening the archive picker makes late restore success a background result", async t => {
  const f = fixture(t); f.view.open(); f.buttons()[0].click();
  f.dialog.close(); assert.equal(document.activeElement, f.fallback);
  f.view.open(); assert.equal(f.query.disabled, true);
  f.state.entries.shift(); f.requested[0].resolve(null); await setImmediate();
  assert.equal(f.dialog.open, true); assert.equal(f.query.disabled, false);
  assert.deepEqual(f.selected, []); assert.equal(f.buttons().length, 1);
});

test("failed restore permits explicit retry and storage retry never selects or restores a chat", async t => {
  const f = fixture(t); f.state.status = "Not saved. Retry before closing."; f.view.open();
  const retry = f.dialog.querySelectorAll("button").find(button => button.textContent === "Retry saving");
  retry.click(); assert.equal(f.state.retries, 1); assert.equal(f.requested.length, 0);
  f.buttons()[0].click();
  assert.ok(f.dialog.querySelectorAll("p").some(node => /Restoring chat.*Not saved/u.test(node.textContent)));
  f.requested[0].reject(new Error("private provider body")); await setImmediate();
  const error = f.dialog.querySelectorAll("p").find(node => node.role === "alert");
  assert.equal(error.hidden, false); assert.doesNotMatch(error.textContent, /private provider/);
  assert.equal(f.dialog.open, true); assert.deepEqual(f.selected, []);
  f.buttons()[0].click(); assert.equal(f.requested[1].id, "a");
  f.requested[1].resolve("Reconnect to restore this chat."); await setImmediate();
  assert.equal(error.textContent, "Reconnect to restore this chat.");
});

test("live removal preserves a deterministic row focus and invalidates detached restore actions", t => {
  const f = fixture(t); f.view.open();
  const filtered = f.buttons()[0]; f.search("設計"); filtered.click(); assert.equal(f.requested.length, 0);
  f.search("");
  const stale = f.buttons()[0]; stale.focus(); f.state.entries.shift(); f.view.sync();
  assert.equal(document.activeElement, f.buttons()[0]); stale.click(); assert.equal(f.requested.length, 0);
  f.search("no match"); assert.equal(f.buttons().length, 0);
  const empty = f.dialog.querySelectorAll("p").find(node => node.textContent === "No archived chats match this search.");
  assert.equal(empty.hidden, false);
  f.state.entries = []; f.view.sync(); assert.equal(empty.textContent, "No archived chats.");
  f.key("Escape"); assert.equal(document.activeElement, f.fallback);
});
