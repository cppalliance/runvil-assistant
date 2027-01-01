import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { queueClear } = await loadSource("composer/queue-clear.ts");
const { FollowUps } = await loadSource("composer/follow-ups.ts");
const message = prompt => ({ prompt, files: [], quotes: [], plugins: null });
const event = (key = "Enter", detail = {}) => ({ key, prevented: false, stopped: false,
  preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; },
  stopImmediatePropagation() { this.stopped = true; }, ...detail });

function fixture(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  const nodes = [], listeners = new Map();
  class Node {
    children = []; isConnected = true; hidden = false; disabled = false; open = false;
    constructor(tag) { this.tag = tag; nodes.push(this); }
    append(...children) { this.children.push(...children); }
    after(node) { this.afterNode = node; }
    setAttribute(name, value) { this[name] = value; }
    checkVisibility() { return !this.hidden; }
    closest() { return this.disabled ? this : null; }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; this.onclose?.(); }
    setSelectionRange(start, end, direction) { Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction }); }
  }
  const body = new Node("body");
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    body, createElement: tag => new Node(tag), addEventListener: (type, listener) => listeners.set(type, listener),
  } });
  t.after(() => { if (original) Object.defineProperty(globalThis, "document", original); else delete globalThis.document; });
  const resume = new Node("button"), editor = new Node("textarea");
  editor.value = "Current draft"; editor.setSelectionRange(2, 7, "backward");
  const queue = new FollowUps(); queue.add(message("First")); queue.add(message("Second")); queue.pause(false);
  const state = { queue, writable: true, refreshed: 0 };
  const sync = queueClear(resume, editor, { writable: () => state.writable,
    refresh: () => { state.refreshed++; sync(state.queue); } });
  sync(queue);
  const trigger = resume.afterNode, dialog = body.children[0], form = dialog.children[0];
  const [title, description, buttons] = form.children;
  const [cancel, confirm] = buttons.children;
  return { queue, state, sync, trigger, dialog, form, title, description, cancel, confirm, editor, listeners };
}

test("Cancel and Escape retain exact rows and draft selection, while confirmation clears once", t => {
  const f = fixture(t), rows = f.queue.messages;
  for (const escape of [false, true]) {
    f.trigger.onclick(); assert.equal(document.activeElement, f.cancel);
    assert.equal(f.title.textContent, "Clear 2 queued messages?");
    f.editor.setSelectionRange(0, 0, "none");
    if (escape) f.dialog.onkeydown(event("Escape")); else f.cancel.onclick();
    assert.equal(f.queue.messages, rows); assert.equal(f.state.refreshed, 0);
    assert.equal(document.activeElement, f.trigger);
    assert.deepEqual([f.editor.value, f.editor.selectionStart, f.editor.selectionEnd, f.editor.selectionDirection], ["Current draft", 2, 7, "backward"]);
  }
  f.trigger.onclick(); const submit = f.form.onsubmit;
  submit(event()); submit(event());
  assert.equal(f.state.refreshed, 1); assert.deepEqual(f.queue.messages, []);
  assert.equal(f.queue.paused, ""); assert.equal(document.activeElement, f.editor);
});

for (const change of ["owner", "remove", "move", "lock", "references", "steer", "edit"]) {
  test(change + " changes retire the dialog and cannot revive stale confirmation", t => {
    const f = fixture(t); f.trigger.onclick(); const stale = f.form.onsubmit;
    if (change === "owner") f.state.queue = new FollowUps();
    if (change === "remove") f.queue.remove(f.queue.messages[0]);
    if (change === "move") f.queue.move(f.queue.messages[0], 1);
    if (change === "lock") f.state.writable = false;
    if (change === "references") f.queue.showReferences([{ message: { id: "x", text: "Unknown", plugins: null }, reference: true }]);
    if (change === "steer") f.queue.steer(f.queue.messages[0], () => true);
    if (change === "edit") f.queue.beginEdit(f.queue.messages[0], { ...message("Draft"), start: 0, end: 1, direction: "none" });
    f.sync(f.state.queue); assert.equal(f.dialog.open, false, change);
    f.state.queue = f.queue; f.state.writable = true; f.queue.showReferences([]); f.queue.reconcileSteering(null);
    if (f.queue.editing) f.queue.finishEdit(false);
    f.sync(f.queue); f.trigger.onclick();
    const rows = f.queue.messages; stale(event());
    assert.equal(f.queue.messages, rows, change); assert.equal(f.state.refreshed, 0);
  });
}

test("confirmation rechecks locks before sync and held Enter cannot submit the restored composer", t => {
  const f = fixture(t); f.trigger.onclick(); f.state.writable = false;
  f.form.onsubmit(event()); assert.equal(f.queue.messages.length, 2); assert.equal(f.dialog.open, false);
  f.state.writable = true; f.sync(f.queue);
  for (const confirm of [false, true]) {
    f.trigger.onclick();
    const composing = event("Enter", { isComposing: true }); f.dialog.onkeydown(composing);
    assert.equal(composing.prevented, true);
    f.dialog.onkeydown(event());
    if (confirm) f.form.onsubmit(event()); else f.cancel.onclick();
    const held = event("Enter", { repeat: true }); f.listeners.get("keydown")(held);
    assert.equal(held.prevented, true); assert.equal(held.stopped, true);
    f.listeners.get("keyup")(event());
    const fresh = event(); f.listeners.get("keydown")(fresh); assert.equal(fresh.prevented, false);
  }
});
