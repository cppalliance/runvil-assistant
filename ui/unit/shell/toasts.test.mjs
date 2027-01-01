import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { toastStack } = await loadSource("shell/toasts.ts");

function fixture(t) {
  let now = 0, nextTimer = 0, changed;
  const timers = new Map(), events = new Map(), dialogs = [];
  const saved = new Map(["window", "document", "HTMLElement", "HTMLDialogElement", "MutationObserver", "performance"]
    .map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  class Element {
    children = []; parentElement = null; dataset = {}; listeners = new Map(); attributes = new Map();
    hidden = false; popover = null; showing = false; shows = 0; hides = 0;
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
    removeAttribute(name) { this.attributes.delete(name); if (name === "popover") this.popover = null; }
    matches(selector) { return selector === ":popover-open" && this.showing; }
    showPopover() { assert.equal(this.popover, "manual"); this.showing = true; this.shows++; }
    hidePopover() { this.showing = false; this.hides++; }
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
  const toasts = toastStack(document), stack = document.body.children[0];
  const advance = (ms, fire = true) => {
    now += ms;
    if (fire) for (const [id, task] of [...timers]) if (task.at <= now) { timers.delete(id); task.run(); }
  };
  return { document, toasts, stack, advance, timers, events, changed: () => changed(),
    dialog() { const dialog = new Dialog(); dialogs.push(dialog); document.body.append(dialog); return dialog; },
    open(dialog) { events.get("beforetoggle")({ target: dialog, newState: "open" }); dialog.open = true; changed(); },
    beginClose(dialog) { events.get("beforetoggle")({ target: dialog, newState: "closed" }); },
    close(dialog) { events.get("beforetoggle")({ target: dialog, newState: "closed" }); dialog.open = false; changed(); },
  };
}

test("concurrent notices stay independent and dismissed handles and detached actions cannot revive work", t => {
  const f = fixture(t), calls = [];
  assert.equal(toastStack(f.document), f.toasts);
  const a = f.toasts.show({ message: "First failure", duration: 0, actions: [{ label: "Retry", run: () => calls.push("old") }] });
  const first = f.stack.children[0], old = first.children[1].children[0].onclick;
  f.toasts.show({ message: "Second failure", duration: 0 });
  a.update({ message: "Still failed", duration: 0, actions: [{ label: "Retry", run: () => calls.push("current") }] });
  old(); assert.deepEqual(calls, []);
  first.children[1].children[0].onclick(); assert.deepEqual(calls, ["current"]);
  a.dismiss(); a.update({ message: "Late completion" }); old();
  assert.equal(f.stack.children.length, 1);
  assert.equal(f.stack.children[0].children[0].textContent, "Second failure");
});

test("finite clocks pause on hover and focus, including an exact-deadline pause, while sticky notices do not expire", async t => {
  const f = fixture(t);
  f.toasts.show({ message: "Undo available", duration: 100 });
  const row = f.stack.children[0];
  f.advance(40); row.onpointerenter(); f.advance(500);
  assert.equal(f.stack.children.length, 1);
  row.onpointerleave(); f.advance(59); assert.equal(f.stack.children.length, 1);
  row.children[2].focus(); row.listeners.get("focusin")(); f.advance(500);
  assert.equal(f.stack.children.length, 1);
  f.document.activeElement = f.document.body; row.listeners.get("focusout")(); await Promise.resolve();
  f.advance(1); assert.equal(f.stack.children.length, 0);
  f.toasts.show({ message: "At deadline", duration: 10 });
  const edge = f.stack.children[0]; f.advance(10, false); edge.onpointerenter(); edge.onpointerleave();
  assert.equal(f.stack.children.length, 0, "zero remaining time is not the sticky sentinel");
  f.toasts.show({ message: "Waiting for a reply", duration: 0 }); f.advance(50000);
  assert.equal(f.stack.children.length, 1);
});

test("updates keep a surviving focused action, reset the full lifetime, and never autofocus a new notice", t => {
  const f = fixture(t), origin = f.document.body;
  f.document.activeElement = origin;
  const note = f.toasts.show({ message: "Archived", actions: [{ label: "Undo", run() {} }] });
  assert.equal(f.document.activeElement, origin);
  const row = f.stack.children[0], undo = row.children[1].children[0];
  undo.focus(); row.listeners.get("focusin")();
  note.update({ message: "Still available", duration: 20, actions: [{ label: "Undo", run() {} }] });
  assert.equal(row.children[1].children[0], undo);
  assert.equal(f.document.activeElement, undo);
  f.advance(500); assert.equal(f.stack.children.length, 1);
});

test("removed focused actions recover inside their notice and focused dismissal uses the next notice then its origin", t => {
  const f = fixture(t);
  const origin = f.document.body;
  origin.focus();
  const first = f.toasts.show({ message: "Archived", duration: 0, actions: [{ label: "Undo", run() {} }] });
  const row = f.stack.children[0]; row.children[1].children[0].focus();
  first.update({ message: "Restoring", duration: 0, actions: [{ label: "View", run() {} }] });
  assert.equal(f.document.activeElement.textContent, "View");
  first.update({ message: "Restored", duration: 0 });
  assert.equal(f.document.activeElement, row.children[2]);
  origin.focus();
  const second = f.toasts.show({ message: "Other failure", duration: 0 });
  row.children[2].focus(); first.dismiss();
  assert.equal(f.document.activeElement, f.stack.children[0].children[2]);
  second.dismiss(); assert.equal(f.document.activeElement, origin);
});

test("replacement action order follows the caller without losing focus and held Enter cannot escape to another control", t => {
  const f = fixture(t);
  const note = f.toasts.show({ message: "Actions", duration: 0, actions: [{ label: "Retry", run() {} }, { label: "View", run() {} }] });
  const actions = f.stack.children[0].children[1], retry = actions.children[0];
  retry.focus();
  note.update({ message: "Reordered", duration: 0, actions: [{ label: "View", run() {} }, { label: "Retry", run: note.dismiss }] });
  assert.deepEqual(actions.children.map(button => button.textContent), ["View", "Retry"]);
  assert.equal(f.document.activeElement, retry);
  f.events.get("keydown")({ key: "Enter", repeat: false }); retry.onclick();
  let prevented = 0, stopped = 0;
  f.events.get("keydown")({ key: "Enter", repeat: true, preventDefault() { prevented++; }, stopImmediatePropagation() { stopped++; } });
  assert.deepEqual([prevented, stopped], [1, 1]);
  f.events.get("keyup")({ key: "Enter" });
  f.events.get("keydown")({ key: "Enter", repeat: false, preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
});

test("invalid options cannot mount a notice or damage an existing notice", t => {
  const f = fixture(t);
  for (const duration of [-1, NaN, Infinity]) assert.throws(() => f.toasts.show({ message: "Invalid", duration }));
  assert.equal(f.stack.children.length, 0);
  assert.equal(f.stack.hidden, true);
  const note = f.toasts.show({ message: "Valid", duration: 0 });
  assert.throws(() => note.update({ message: "Invalid", actions: [{ label: "Same", run() {} }, { label: "Same", run() {} }] }));
  assert.equal(f.stack.children[0].children[0].textContent, "Valid");
});

test("the stack follows modal opening order rather than DOM order and retains its focused control", async t => {
  const f = fixture(t), earlier = f.dialog(), later = f.dialog();
  f.toasts.show({ message: "Failure", duration: 0, actions: [{ label: "Retry", run() {} }] });
  const retry = f.stack.children[0].children[1].children[0];
  retry.focus();
  f.open(later); assert.equal(f.stack.parentElement, later);
  f.open(earlier); assert.equal(f.stack.parentElement, earlier);
  assert.equal(f.document.activeElement, retry);
  f.close(earlier); assert.equal(f.stack.parentElement, later);
  f.close(later); assert.equal(f.stack.parentElement, f.document.body);
  await Promise.resolve();
  assert.equal(f.document.activeElement, retry);
});


test("only nonempty modal notices use manual presentation and close retires it before command callbacks", async t => {
  const f = fixture(t), modal = f.dialog();
  const note = f.toasts.show({ message: "Keep available", duration: 0 });
  assert.equal(f.stack.popover, null); assert.equal(f.stack.showing, false);
  f.open(modal);
  assert.equal(f.stack.popover, "manual"); assert.equal(f.stack.showing, true);
  const shows = f.stack.shows; f.changed(); f.changed();
  assert.equal(f.stack.shows, shows, "ordinary mutations do not reopen or promote the stack");
  f.beginClose(modal);
  assert.equal(f.stack.showing, false, "close retires before even the dialog open attribute changes");
  assert.equal(f.stack.popover, null);
  modal.open = false; f.changed();
  assert.equal(f.stack.parentElement, f.document.body); assert.equal(f.stack.popover, null);
  f.open(modal); note.dismiss();
  assert.equal(f.stack.hidden, true); assert.equal(f.stack.showing, false); assert.equal(f.stack.popover, null);
  note.update({ message: "Late success" }); assert.equal(f.stack.showing, false);
  await Promise.resolve(); assert.equal(f.stack.showing, false);
});

test("modal handoffs preserve current focus and remaining lifetime without reclaiming focus from a newer dialog", async t => {
  const f = fixture(t), first = f.dialog(), second = f.dialog();
  f.toasts.show({ message: "Expires once", duration: 100 });
  f.advance(40); f.open(first); f.advance(20);
  const focused = new first.constructor(); second.append(focused); focused.focus();
  f.open(second);
  assert.equal(f.document.activeElement, focused); assert.equal(f.stack.parentElement, second);
  f.close(second); assert.equal(f.stack.parentElement, first);
  assert.equal(f.document.activeElement, focused, "placement does not take another control's focus");
  f.advance(39); assert.equal(f.stack.children.length, 1);
  f.advance(1); assert.equal(f.stack.children.length, 0); assert.equal(f.stack.showing, false);
  await Promise.resolve(); assert.equal(f.stack.showing, false);
});

test("focused notice controls survive reparenting but last dismissal retires presentation before focus recovery", t => {
  const f = fixture(t), modal = f.dialog();
  const notice = f.toasts.show({ message: "Action", duration: 0, actions: [{ label: "Retry", run() {} }] });
  const retry = f.stack.children[0].children[1].children[0]; retry.focus();
  f.open(modal); assert.equal(f.document.activeElement, retry);
  f.close(modal); assert.equal(f.document.activeElement, retry); assert.equal(f.stack.popover, null);
  notice.dismiss(); assert.equal(f.document.activeElement, f.document.body);
  assert.equal(f.stack.showing, false);
});
