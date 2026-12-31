import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { queuedEdit } = await loadSource("composer/queued-edit.ts");
function fixture(t) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  const listeners = new Map(), button = { isConnected: true }, calls = [];
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    createElement: () => button,
    addEventListener: (name, fn) => listeners.set(name, fn),
  } });
  t.after(() => { if (before) Object.defineProperty(globalThis, "document", before); else delete globalThis.document; });
  const chat = { queue: { editing: true, editingPrompt: "Original" } };
  const state = { active: chat, writable: true }, prompt = { value: "Changed" };
  const ui = queuedEdit({ before: node => assert.equal(node, button) }, prompt, {
    current: () => state.active, writable: () => state.writable,
    finish: current => { calls.push(current); current.queue.editing = false; ui.sync(); },
  });
  ui.sync();
  return { ui, state, chat, prompt, button, calls, listeners };
}
function enter(extra = {}) {
  return { key: "Enter", prevented: false, stopped: false,
    preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...extra };
}

test("Cancel discards changed, empty and oversized edits without relying on the Save state", t => {
  const f = fixture(t);
  assert.equal(f.button.type, "button");
  assert.equal(f.button.textContent, "Cancel edit");
  for (const value of ["Changed", "", "x".repeat(65537)]) {
    f.prompt.value = value; f.chat.queue.editing = true; f.ui.sync();
    assert.equal(f.ui.undo(), false, "Undo keeps its existing exact-original-text rule");
    f.button.onclick();
    assert.equal(f.button.hidden, true);
  }
  assert.deepEqual(f.calls, [f.chat, f.chat, f.chat]);
});

test("Undo and Cancel share current-chat writable and active-edit guards", t => {
  const f = fixture(t);
  f.state.active = { queue: { editing: true, editingPrompt: "Other" } };
  f.button.onclick(); assert.deepEqual(f.calls, [], "A stale displayed control cannot cancel another chat");
  f.state.active = f.chat;
  f.state.writable = false;
  f.button.onclick(); assert.deepEqual(f.calls, [], "Recheck a lock before the next render");
  f.prompt.value = "Original"; assert.equal(f.ui.undo(), false);
  f.ui.sync(); assert.equal(f.button.disabled, true);
  f.state.writable = true; f.ui.sync();
  f.button.isConnected = false; f.button.onclick(); assert.deepEqual(f.calls, []);
  f.button.isConnected = true;
  f.chat.queue.editing = false; f.button.onclick(); assert.deepEqual(f.calls, []);
  f.chat.queue.editing = true;
  assert.equal(f.ui.undo(), true); assert.deepEqual(f.calls, [f.chat]);
  f.button.onclick(); assert.deepEqual(f.calls, [f.chat], "Hidden controls cannot repeat cancellation");
  f.state.active = undefined; f.ui.sync(); assert.equal(f.ui.undo(), false);
});

test("Enter cancellation suppresses held-key submission and ignores composition or modified keys", t => {
  const f = fixture(t);
  for (const extra of [{ repeat: true }, { isComposing: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
    const event = enter(extra); f.button.onkeydown(event);
    assert.equal(event.prevented, true); assert.deepEqual(f.calls, []);
  }
  const first = enter(); f.listeners.get("keydown")(first); f.button.onkeydown(first);
  assert.deepEqual(f.calls, [f.chat]);
  const repeat = enter({ repeat: true }); f.listeners.get("keydown")(repeat);
  assert.equal(repeat.prevented, true); assert.equal(repeat.stopped, true);
  f.listeners.get("keyup")(enter());
  const fresh = enter(); f.listeners.get("keydown")(fresh);
  assert.equal(fresh.prevented, false);
});
