import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";

const { aboutDialog } = await loadSource("shell/about.ts");

class Node extends EventTarget {
  children = []; attributes = {}; open = false; isConnected = true;
  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { document.activeElement = this; }
  closest() { return null; }
  showModal() { this.origin = document.activeElement; this.open = true; }
  close() { this.open = false; this.origin?.focus(); }
}
class Input extends Node {
  value = "Keep this unsent draft"; selectionStart = 5; selectionEnd = 9; selectionDirection = "backward";
  setSelectionRange(start, end, direction) {
    this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction;
  }
}
function key(target, name, fields = {}) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), { key: name, ...fields });
  target.dispatchEvent(event);
  return event;
}
function fixture(t, native = true) {
  const names = ["document", "window", "isTauri", "HTMLInputElement", "HTMLTextAreaElement"];
  const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  t.after(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const pending = [], calls = [], document = new EventTarget();
  document.body = new Node(); document.createElement = () => new Node();
  globalThis.document = document;
  globalThis.HTMLInputElement = Input; globalThis.HTMLTextAreaElement = Input;
  globalThis.isTauri = native;
  globalThis.window = { __TAURI_INTERNALS__: { invoke(command) {
    calls.push(command);
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  } } };
  const origin = new Input(); origin.focus();
  const open = aboutDialog(), dialog = document.body.children[0];
  const [title, version, form] = dialog.children, close = form.children[0];
  return { open, dialog, title, version, close, origin, pending, calls,
    finishClose() { dialog.dispatchEvent(new Event("close")); },
    async resolve(index, value) { pending[index].resolve(value); await setImmediate(); },
    async reject(index) { pending[index].reject(new Error("Unavailable")); await setImmediate(); },
  };
}

test("About is usable in a browser without invoking a desktop capability", t => {
  const f = fixture(t, false); f.open();
  assert.equal(f.title.textContent, "About Runvil Assistant");
  assert.equal(f.dialog.attributes["aria-labelledby"], f.title.id);
  assert.equal(f.version.textContent, "Browser client");
  assert.equal(document.activeElement, f.close);
  assert.deepEqual(f.calls, []);
  key(f.dialog, "Escape"); f.finishClose(); f.open();
  assert.equal(f.version.textContent, "Browser client"); assert.deepEqual(f.calls, []);
});

test("repeated opens share the visible dialog and its pending native version read", async t => {
  const f = fixture(t); f.open();
  assert.equal(f.version.textContent, "Loading version…");
  f.title.focus(); f.open();
  assert.equal(document.activeElement, f.title, "Repeat open does not move focus");
  assert.deepEqual(f.calls, ["plugin:app|version"]);
  await f.resolve(0, "2.3.4-rc.1");
  assert.equal(f.version.textContent, "Version 2.3.4-rc.1");
  f.open(); assert.equal(f.calls.length, 1);
});

test("closing during lookup makes its reply inert and reopening owns a fresh lookup", async t => {
  const f = fixture(t); f.open(); f.dialog.close(); f.open();
  f.finishClose(); // An old queued close event cannot invalidate the new opening.
  await f.resolve(0, "old");
  assert.equal(f.version.textContent, "Loading version…");
  await f.resolve(1, "new"); assert.equal(f.version.textContent, "Version new");
  f.dialog.close(); f.finishClose(); f.open(); f.dialog.close(); f.finishClose();
  await f.resolve(2, "closed");
  assert.equal(f.dialog.open, false);
  assert.equal(f.version.textContent, "Loading version…");
  assert.equal(document.activeElement, f.origin);
});

test("native lookup failure leaves Close usable and a later opening can recover", async t => {
  const f = fixture(t); f.open(); await f.reject(0);
  assert.equal(f.version.textContent, "Version unavailable");
  assert.equal(f.dialog.open, true); assert.equal(document.activeElement, f.close);
  key(f.dialog, "Escape"); f.finishClose(); f.open();
  await f.resolve(1, "3.0.0"); assert.equal(f.version.textContent, "Version 3.0.0");
});

test("late native failure cannot replace the reopened dialog's successful version", async t => {
  const f = fixture(t); f.open(); f.dialog.close(); f.finishClose(); f.open();
  await f.resolve(1, "3.0.0"); await f.reject(0);
  assert.equal(f.version.textContent, "Version 3.0.0");
});

test("About rejects held and composing activation, and held Close cannot submit the restored draft", t => {
  const f = fixture(t, false); f.open();
  assert.equal(key(f.dialog, "Enter", { repeat: true }).defaultPrevented, true);
  assert.equal(key(f.dialog, "Enter", { isComposing: true }).defaultPrevented, true);
  assert.equal(key(f.dialog, "Escape", { isComposing: true }).defaultPrevented, false);
  assert.equal(key(f.dialog, "Escape", { shiftKey: true }).defaultPrevented, false);
  assert.equal(f.dialog.open, true);
  key(document, "Enter"); key(f.dialog, "Enter"); f.dialog.close(); f.finishClose();
  let draftEvents = 0;
  document.addEventListener("keydown", () => { draftEvents++; });
  assert.equal(key(document, "Enter", { repeat: true }).defaultPrevented, true);
  assert.equal(draftEvents, 0);
  document.dispatchEvent(Object.assign(new Event("keyup"), { key: "Enter" }));
  assert.equal(key(document, "Enter").defaultPrevented, false); assert.equal(draftEvents, 1);
});

test("dismissal restores only the unchanged connected original field's selection", t => {
  const f = fixture(t, false);
  for (const outcome of ["same", "changed", "disconnected", "other-focus", "inert"]) {
    f.origin.value = "Keep this unsent draft"; f.origin.isConnected = true; f.origin.closest = () => null;
    f.origin.focus(); f.origin.setSelectionRange(5, 9, "backward"); f.open();
    assert.equal(key(f.dialog, "Escape").defaultPrevented, true);
    f.origin.setSelectionRange(0, 0, "none");
    if (outcome === "changed") f.origin.value = "Updated draft";
    if (outcome === "disconnected") f.origin.isConnected = false;
    if (outcome === "other-focus") new Node().focus();
    if (outcome === "inert") f.origin.closest = () => f.origin;
    const focused = document.activeElement; f.finishClose();
    assert.deepEqual([f.origin.selectionStart, f.origin.selectionEnd, f.origin.selectionDirection],
      outcome === "same" ? [5, 9, "backward"] : [0, 0, "none"], outcome);
    assert.equal(document.activeElement, focused);
    assert.equal(f.origin.value, outcome === "changed" ? "Updated draft" : "Keep this unsent draft");
  }
});
