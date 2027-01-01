import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { queueDelete } = await loadSource("composer/queue-delete.ts");
const { FollowUps } = await loadSource("composer/follow-ups.ts");
const message = prompt => ({ prompt, files: [], quotes: [], plugins: null });

function fixture(t) {
  let now = 0, nextTimer = 0, changed;
  const timers = new Map(), events = new Map(), dialogs = [];
  const saved = new Map(["window", "document", "HTMLElement", "HTMLDialogElement", "MutationObserver", "performance"]
    .map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  class Element {
    children = []; parentElement = null; dataset = {}; listeners = new Map(); attributes = new Map();
    hidden = false;
    get childElementCount() { return this.children.length; }
    get isConnected() { return this === document.body || !!this.parentElement?.isConnected; }
    append(...nodes) {
      for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); }
    }
    insertBefore(node, before) {
      node.remove(); node.parentElement = this;
      this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, node);
    }
    remove() {
      if (this.contains(document.activeElement)) document.activeElement = document.body;
      if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
      this.parentElement = null;
    }
    contains(node) { return this === node || this.children.some(child => child.contains(node)); }
    focus() { document.activeElement = this; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    checkVisibility() { return !this.hidden; }
    closest() { return null; }
    querySelector() { return this.children.find(node => node.type === "button") ?? this.children.map(node => node.querySelector()).find(Boolean) ?? null; }
    addEventListener(name, run) { this.listeners.set(name, run); }
  }
  class Dialog extends Element { open = false; }
  const document = { body: new Element(), activeElement: null, createElement: () => new Element(),
    querySelectorAll: () => dialogs.filter(dialog => dialog.open), addEventListener: (name, run) => events.set(name, run) };
  for (const [name, value] of Object.entries({
    document, HTMLElement: Element, HTMLDialogElement: Dialog,
    MutationObserver: class { constructor(run) { changed = run; } observe() {} },
    performance: { now: () => now }, window: {
      setTimeout(run, ms) { const id = ++nextTimer; timers.set(id, { run, at: now + ms }); return id; },
      clearTimeout(id) { timers.delete(id); },
    },
  })) Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  const editor = new Element(); document.body.append(editor);
  editor.ownerDocument = document; editor.value = "Current draft";
  editor.selectionStart = 2; editor.selectionEnd = 8; editor.selectionDirection = "backward";
  editor.setCustomValidity = () => {};
  editor.setSelectionRange = (start, end, direction) => Object.assign(editor, { selectionStart: start, selectionEnd: end, selectionDirection: direction });
  const queue = new FollowUps(); queue.add(message("A")); queue.add(message("B"));
  const state = { queue, writable: true, refreshed: 0 };
  const deletion = queueDelete(editor, { writable: () => state.writable,
    refresh: () => { state.refreshed++; deletion.sync(state.queue); } });
  deletion.sync(queue);
  const stack = document.body.children[1];
  const advance = (ms, fire = true) => {
    now += ms;
    if (fire) for (const [id, task] of [...timers]) if (task.at <= now) { timers.delete(id); task.run(); }
  };
  return { document, queue, state, deletion, editor, stack, advance, timers, events, changed: () => changed(),
    dialog() { const dialog = new Dialog(); dialogs.push(dialog); document.body.append(dialog); return dialog; },
    open(dialog) { events.get("beforetoggle")({ target: dialog, newState: "open" }); dialog.open = true; changed(); },
    close(dialog) { dialog.open = false; changed(); },
  };
}

test("Delete and Undo preserve the current draft selection and restore the exact rows paused", t => {
  const f = fixture(t), rows = f.queue.messages;
  f.deletion.remove(f.queue, rows[0]);
  const notice = f.stack.children[0], undo = notice.children[1].children[0];
  assert.equal(notice.children[0].textContent, "Queued message deleted.");
  assert.equal(f.document.activeElement, f.editor);
  f.editor.value = "New draft"; f.editor.setSelectionRange(1, 5, "forward");
  undo.focus(); undo.onclick();
  assert.equal(f.queue.messages, rows); assert.equal(f.queue.paused, "Queue paused");
  assert.equal(f.state.refreshed, 2); assert.equal(f.stack.children.length, 0);
  assert.equal(f.document.activeElement, f.editor);
  assert.deepEqual([f.editor.value, f.editor.selectionStart, f.editor.selectionEnd, f.editor.selectionDirection], ["New draft", 1, 5, "forward"]);
  undo.onclick(); assert.equal(f.state.refreshed, 2);
});

for (const reason of ["owner", "lock", "consume", "dismiss", "expire", "replace"]) {
  test(reason + " permanently retires the notice and captured Undo action", t => {
    const f = fixture(t), removed = f.queue.messages[0];
    f.deletion.remove(f.queue, removed);
    const notice = f.stack.children[0], stale = notice.children[1].children[0].onclick;
    if (reason === "owner") { f.state.queue = new FollowUps(); f.deletion.sync(f.state.queue); }
    if (reason === "lock") { f.state.writable = false; f.deletion.sync(f.queue); }
    if (reason === "consume") { f.queue.consume(removed.id, removed.prompt); f.deletion.sync(f.queue); }
    if (reason === "dismiss") notice.children[2].onclick();
    if (reason === "expire") f.advance(5000);
    if (reason === "replace") f.deletion.remove(f.queue, f.queue.messages[0]);
    f.state.queue = f.queue; f.state.writable = true; f.deletion.sync(f.queue);
    const rows = f.queue.messages, refreshes = f.state.refreshed;
    stale(); f.deletion.sync(f.queue);
    assert.equal(f.queue.messages, rows); assert.equal(f.state.refreshed, refreshes);
    assert.equal(f.stack.children.length, reason === "replace" ? 1 : 0);
  });
}

test("Undo checks writable immediately and shared notice handoff blocks held Enter after focus restoration", t => {
  const f = fixture(t);
  f.deletion.remove(f.queue, f.queue.messages[0]);
  const undo = f.stack.children[0].children[1].children[0];
  f.state.writable = false; undo.onclick(); f.state.writable = true; undo.onclick();
  assert.equal(f.queue.messages.length, 1);
  f.deletion.remove(f.queue, f.queue.messages[0]);
  const action = f.stack.children[0].children[1].children[0];
  f.events.get("keydown")({ key: "Enter" }); action.onclick();
  const held = { key: "Enter", repeat: true, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
  f.events.get("keydown")(held);
  assert.equal(held.prevented, true); assert.equal(held.stopped, true);
  assert.equal(f.queue.messages.length, 1); assert.equal(f.queue.paused, "Queue paused");
});
