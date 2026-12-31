import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({
  absWorkingDir: fileURLToPath(new URL("../../src/", import.meta.url)),
  stdin: { contents: 'export { turnBookmarks } from "./transcript/turn-bookmarks"; export { turnSource } from "./transcript/conversation-copy";',
    resolveDir: fileURLToPath(new URL("../../src/", import.meta.url)) },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { turnBookmarks, turnSource } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

class Element {
  children = []; parentElement = null; attributes = new Set(); listeners = new Map();
  scrollTop = 0; scrollLeft = 0; hidden = false; textContent = "";
  get isConnected() { return document.body.contains(this); }
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  replaceChildren(...nodes) { for (const child of this.children) child.parentElement = null; this.children = []; this.append(...nodes); }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name) { this.attributes.add(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  closest() { return null; }
  focus() { document.activeElement = this; }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  event(name, fields = {}) {
    const event = { target: document.activeElement, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...fields };
    this.listeners.get(name)?.(event); return event;
  }
}
class Button extends Element { click() { this.onclick?.(); } }
class Dialog extends Element { open = false; showModal() { this.open = true; } close() { this.open = false; } }
class List extends Element {}
class Input extends Element {
  value = "Keep rich draft"; selectionStart = 2; selectionEnd = 6; selectionDirection = "backward";
  setSelectionRange(start, end, direction) { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; }
}

function fixture(t) {
  const globals = { HTMLElement: Element, HTMLButtonElement: Button, HTMLDialogElement: Dialog,
    HTMLOListElement: List, HTMLInputElement: Input, HTMLTextAreaElement: Input };
  const saved = new Map([...Object.keys(globals), "document"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const document = new Element(), body = new Element(), transcript = new Element(), editor = new Input();
  const dialog = new Dialog(), list = new List(), empty = new Element(), error = new Element(), cancel = new Button();
  const nodes = { "turn-bookmarks": dialog, "turn-bookmarks-list": list, "turn-bookmarks-empty": empty,
    "turn-bookmarks-error": error, "turn-bookmarks-cancel": cancel };
  Object.assign(document, { body, activeElement: editor, getSelection: () => null,
    createElement: tag => tag === "button" ? new Button() : new Element(),
    getElementById: id => nodes[id], querySelector: () => dialog.open ? dialog : null });
  Object.assign(globalThis, globals, { document });
  t.after(() => { for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  body.append(transcript, editor, dialog); dialog.append(list, empty, error, cancel);
  const chat = { id: "chat", body: new Element() }; transcript.append(chat.body);
  const state = { current: chat, expanded: true, files: true, queue: ["queued"], approval: {}, attachments: ["draft.txt"], quotes: ["quote"] };
  const visits = [], attempts = [];
  const view = turnBookmarks(transcript, {
    current: () => state.current,
    goTo(row, leave) {
      attempts.push(row);
      if (row.parentElement !== state.current.body) return false;
      leave(); state.expanded = false; state.files = false; row.focus(); visits.push(row); return true;
    },
  });
  const add = (prompt, bookmarked = true) => {
    const row = new Element(); chat.body.append(row); turnSource(row, prompt, [], []);
    if (bookmarked) row.setAttribute("data-bookmarked"); return row;
  };
  return { view, state, visits, attempts, add, chat, editor, transcript, dialog, list, empty, error, cancel,
    buttons: () => list.children.map(item => item.children[0]),
    key: (key, fields = {}) => document.event("keydown", { key, ...fields }),
    release: key => document.event("keyup", { key }) };
}

test("snapshot numbers count recorded turns, distinguish duplicate prompts and include failed or textless turns", t => {
  const f = fixture(t); f.chat.body.append(new Element());
  f.add("Unmarked", false); const first = f.add("Duplicate"), second = f.add("Duplicate"), textless = f.add("");
  f.view.action().run();
  assert.deepEqual(f.buttons().map(button => button.children.map(node => node.textContent)),
    [["Turn 2", "Duplicate"], ["Turn 3", "Duplicate"], ["Turn 4", "(No message text)"]]);
  f.add("Later bookmark"); assert.equal(f.buttons().length, 3);
  f.buttons()[1].click(); assert.deepEqual(f.visits, [second]); assert.notEqual(first, second);
  f.view.action().run(); assert.equal(f.buttons().length, 4);
  f.buttons()[2].click(); assert.deepEqual(f.visits, [second, textless]);
});

test("empty loaded chats explain bookmarking; captured actions cannot open another chat", t => {
  const f = fixture(t); const captured = f.view.action(); captured.run();
  assert.equal(f.empty.hidden, false); assert.equal(document.activeElement, f.cancel);
  f.cancel.click(); f.state.current = { id: "chat", body: new Element() }; captured.run();
  assert.equal(f.dialog.open, false); f.state.current = undefined; assert.equal(f.view.action(), undefined);
});

test("removed bookmarks and replaced rows remain open without redirecting; reopening refreshes the snapshot", t => {
  const f = fixture(t), first = f.add("Same"), second = f.add("Same"); f.view.action().run();
  const old = f.buttons()[0]; first.removeAttribute("data-bookmarked"); old.click();
  assert.match(f.error.textContent, /bookmark was removed/); assert.equal(f.dialog.open, true); assert.deepEqual(f.attempts, []);
  f.chat.body.replaceChildren(new Element(), second); f.buttons()[1].click();
  assert.deepEqual(f.visits, [second]); old.click(); assert.deepEqual(f.visits, [second]);
  f.view.action().run(); const button = f.buttons()[0]; f.chat.body.replaceChildren(new Element()); button.click();
  assert.match(f.error.textContent, /turn is no longer available/); assert.equal(f.dialog.open, true);
  f.cancel.click(); f.view.action().run(); assert.equal(f.empty.hidden, false);
});

test("cancel restores origin selection and scroll; success leaves draft and pending work untouched", t => {
  const f = fixture(t), row = f.add("Useful"); f.editor.scrollTop = 55; f.transcript.scrollTop = 240;
  const pending = { queue: f.state.queue, approval: f.state.approval, attachments: f.state.attachments, quotes: f.state.quotes };
  f.view.action().run(); f.editor.setSelectionRange(0, 0, "none"); f.transcript.scrollTop = 999;
  f.key("Escape"); assert.equal(document.activeElement, f.editor);
  assert.deepEqual([f.editor.selectionStart, f.editor.selectionEnd, f.editor.selectionDirection, f.editor.scrollTop], [2, 6, "backward", 55]);
  assert.equal(f.transcript.scrollTop, 240); assert.equal(f.state.files, true); assert.equal(f.state.expanded, true);
  f.view.action().run(); f.key("Enter"); assert.equal(document.activeElement, row); assert.equal(f.state.files, false);
  assert.equal(f.state.expanded, false); assert.equal(f.editor.value, "Keep rich draft");
  for (const [name, value] of Object.entries(pending)) assert.equal(f.state[name], value);
});

test("chat switches close without restoring old focus, and a fresh window has no bookmark state", t => {
  const f = fixture(t); f.add("Useful"); f.view.action().run(); const other = new Element(); other.focus();
  f.state.current = { id: "other", body: new Element() }; f.view.sync();
  assert.equal(f.dialog.open, false); assert.equal(document.activeElement, other);
  f.state.current = f.chat; f.view.action().run(); assert.equal(f.buttons().length, 1); f.cancel.click();
  f.chat.body.replaceChildren(); f.add("Useful", false); f.view.action().run(); assert.equal(f.empty.hidden, false);
});

test("composition, modifiers and held Enter, Escape and Space cannot leak into the underlying draft", t => {
  const f = fixture(t); f.add("Useful");
  for (const key of ["Enter", "Escape", " "]) {
    f.view.action().run(); f.dialog.event("compositionstart"); f.key(key); assert.equal(f.dialog.open, true);
    f.dialog.event("compositionend"); f.key(key, { ctrlKey: true }); f.key(key, { repeat: true }); assert.equal(f.dialog.open, true);
    f.key(key); assert.equal(f.dialog.open, false); assert.equal(f.key(key, { repeat: true }).prevented, true);
    f.release(key); assert.equal(f.key(key, { repeat: true }).prevented, false);
  }
});
