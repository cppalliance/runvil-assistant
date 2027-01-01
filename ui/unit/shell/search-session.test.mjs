import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { searchSession } = await loadSource("shell/search-session.ts");

class Control {
  children = []; listeners = new Map(); attrs = new Map(); isConnected = true;
  hidden = false; disabled = false; inert = false;
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  checkVisibility() { return !this.hidden; }
  closest() { return this.inert || this.disabled ? this : null; }
  focus() { document.activeElement = this; }
  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? []; list.push(listener); this.listeners.set(type, list);
  }
  event(type, fields = {}) {
    const event = { target: this, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...fields };
    if (this !== document) for (const listener of document.listeners.get(type) ?? []) {
      listener(event); if (event.stopped) return event;
    }
    for (const listener of this.listeners.get(type) ?? []) { listener(event); if (event.stopped) return event; }
    this["on" + type]?.(event);
    return event;
  }
}
class Input extends Control {
  value = ""; selectionStart = 0; selectionEnd = 0; selectionDirection = "none";
  setSelectionRange(start, end, direction = "none") {
    this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction;
  }
}
function fixture(t) {
  for (const [name, value] of Object.entries({ Node: Control, HTMLElement: Control,
    HTMLInputElement: Input, HTMLTextAreaElement: Input })) globalThis[name] = value;
  const dialogs = [], calls = [], origin = new Input(), fallback = new Input();
  origin.value = "Original unsent draft"; origin.setSelectionRange(2, 7, "backward");
  globalThis.document = Object.assign(new Control(), { activeElement: origin,
    createElement: () => new Control(), querySelectorAll: () => dialogs.filter(dialog => dialog.open) });
  t.after(() => { for (const name of ["Node", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "document"]) delete globalThis[name]; });
  function view(scope) {
    const dialog = new Control(), input = new Input(), close = new Control();
    dialog.append(input, close); dialogs.push(dialog);
    dialog.querySelector = () => close;
    let opener;
    dialog.showModal = () => { opener = document.activeElement; dialog.open = true; input.focus(); };
    dialog.close = () => {
      dialog.open = false; opener?.focus();
      if (opener instanceof Input) opener.setSelectionRange(0, 0);
    };
    const state = { dialog, input, close, visits: [], begins: 0, leaves: 0, visible: false,
      begin() { state.begins++; calls.push([scope, "begin", document.activeElement, origin.selectionStart]); },
      enter(visit) { state.visits.push(visit); state.visible = true; calls.push([scope, "enter", input.value]); },
      leave() { state.leaves++; state.visible = false; },
    };
    return state;
  }
  const actions = view("actions"), chats = view("chats");
  const owner = searchSession({ actions, chats }, fallback);
  const flush = scope => ({ actions, chats })[scope].dialog.onclose();
  const scopeButton = (view, index) => view.dialog.children.at(-1).children[index];
  return { owner, actions, chats, origin, fallback, calls, dialogs, flush, scopeButton };
}
const range = input => [input.value, input.selectionStart, input.selectionEnd, input.selectionDirection];

test("one query and original opener survive same-scope focus, buttons and rapid delayed close events", t => {
  const f = fixture(t); f.owner.open("actions");
  assert.equal(f.actions.begins, 1); assert.equal(f.chats.begins, 1);
  assert.equal(f.calls[0][2], f.origin); assert.equal(f.calls[1][2], f.origin);
  f.actions.input.value = "  exact QUERY  "; f.actions.input.setSelectionRange(2, 8, "backward");
  const saved = range(f.actions.input), oldVisit = f.actions.visits[0];
  const staleButton = f.scopeButton(f.actions, 1).onclick, staleClose = f.actions.close.onclick;
  f.owner.open("actions"); assert.deepEqual(range(f.actions.input), saved);
  f.scopeButton(f.actions, 1).onclick(); assert.deepEqual(range(f.chats.input), saved);
  assert.equal(f.actions.visible, false); assert.equal(document.activeElement, f.chats.input);
  assert.equal(f.scopeButton(f.chats, 0).attrs.get("aria-pressed"), "false");
  assert.equal(f.scopeButton(f.chats, 1).attrs.get("aria-pressed"), "true");
  f.owner.open("actions");
  f.flush("actions"); f.flush("chats");
  assert.equal(f.actions.dialog.open, true); assert.equal(f.actions.visible, true);
  assert.deepEqual(range(f.actions.input), saved);
  oldVisit.finish(() => assert.fail("Departed selection ran")); staleButton(); staleClose();
  assert.equal(f.actions.dialog.open, true); assert.equal(f.chats.dialog.open, false);
  f.actions.close.onclick(); f.flush("actions");
  assert.equal(document.activeElement, f.origin);
  assert.deepEqual(range(f.origin), ["Original unsent draft", 2, 7, "backward"]);
  f.owner.open("chats");
  assert.equal(f.chats.input.value, ""); assert.equal(f.chats.begins, 2);
  oldVisit.finish(() => assert.fail("Old session finished a new one"));
  assert.equal(f.chats.dialog.open, true);
});

test("accepted completion runs once after close and original restoration, and may own the next modal", t => {
  const f = fixture(t); f.owner.open("actions");
  let count = 0;
  const visit = f.actions.visits[0];
  visit.finish(() => {
    count++; assert.equal(f.actions.dialog.open, false); assert.equal(document.activeElement, f.origin);
    assert.deepEqual(range(f.origin), ["Original unsent draft", 2, 7, "backward"]);
    const modal = new Control(); modal.open = true; f.dialogs.push(modal); modal.focus();
  });
  assert.equal(count, 0); f.flush("actions"); f.flush("actions");
  visit.finish(() => { count++; }); assert.equal(count, 1);
  assert.equal(document.activeElement, f.dialogs.at(-1));
  f.owner.open("chats"); assert.equal(f.chats.dialog.open, undefined);
});

test("a fresh session supersedes pending acceptance, and a new modal prevents delayed focus theft", t => {
  for (const next of ["session", "modal"]) {
    const f = fixture(t); f.owner.open("actions");
    f.actions.visits[0].finish(() => assert.fail("Superseded selection ran"));
    if (next === "session") f.owner.open("chats");
    else { const modal = new Control(); modal.open = true; f.dialogs.push(modal); modal.focus(); }
    const focused = document.activeElement; f.flush("actions");
    assert.equal(document.activeElement, focused);
  }
});

test("changed draft selection survives native close resets and unavailable origins use only an available fallback", t => {
  const f = fixture(t); f.owner.open("actions");
  f.origin.value = "A newer live draft"; f.origin.setSelectionRange(4, 9, "forward");
  f.owner.open("chats"); f.flush("actions");
  assert.deepEqual(range(f.origin), ["A newer live draft", 4, 9, "forward"]);
  f.chats.close.onclick(); f.flush("chats");
  assert.deepEqual(range(f.origin), ["A newer live draft", 4, 9, "forward"]);
  for (const unavailable of ["hidden", "disabled", "inert", "disconnected"]) {
    f.origin.focus(); f.owner.open("actions");
    if (unavailable === "disconnected") f.origin.isConnected = false;
    else f.origin[unavailable] = true;
    f.actions.close.onclick(); f.flush("actions");
    assert.equal(document.activeElement, f.fallback, unavailable);
    f.origin.hidden = f.origin.disabled = f.origin.inert = false; f.origin.isConnected = true;
  }
});

test("composition blocks opening, handoff, activation and cancellation; held Enter never reaches destination or composer", t => {
  const f = fixture(t);
  f.origin.event("compositionstart"); f.owner.open("actions");
  assert.equal(f.actions.dialog.open, undefined);
  f.origin.event("compositionend"); f.owner.open("actions");
  f.actions.input.event("compositionstart");
  f.scopeButton(f.actions, 1).onclick(); f.owner.open("chats");
  f.actions.visits[0].finish(() => assert.fail("Composing selection ran"));
  f.actions.close.onclick(); f.actions.dialog.event("cancel");
  assert.equal(f.actions.dialog.open, true);
  assert.equal(f.actions.input.event("keydown", { key: "Escape" }).prevented, true);
  f.actions.input.event("compositionend");
  f.scopeButton(f.actions, 1).event("keydown", { key: "Enter" });
  f.scopeButton(f.actions, 1).onclick(); f.flush("actions");
  assert.equal(f.chats.input.event("keydown", { key: "Enter", repeat: true }).stopped, true);
  f.chats.input.event("keyup", { key: "Enter" });
  f.chats.input.event("keydown", { key: "Enter" }); f.chats.visits[0].finish(); f.flush("chats");
  assert.equal(f.origin.event("keydown", { key: "Enter", repeat: true }).stopped, true);
  f.origin.event("keyup", { key: "Enter" });
  assert.equal(f.origin.event("keydown", { key: "Enter", repeat: true }).prevented, false);
});
