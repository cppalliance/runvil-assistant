import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { editDraft } = await loadSource("composer/draft-edit.ts");
function fixture(t) {
  const priorInput = Object.getOwnPropertyDescriptor(globalThis, "InputEvent");
  globalThis.InputEvent = class extends Event { constructor(type, options) { super(type, options); this.data = options.data; this.inputType = options.inputType; } };
  t.after(() => { if (priorInput) Object.defineProperty(globalThis, "InputEvent", priorInput); else delete globalThis.InputEvent; });
  const prior = Object.getOwnPropertyDescriptor(globalThis, "document");
  const listeners = new Map();
  const prompt = {
    value: "alpha beta", selectionStart: 1, selectionEnd: 3, selectionDirection: "backward",
    isConnected: true, readOnly: false, disabled: false,
    closest() { return null; }, checkVisibility() { return true; },
    focus() { document.activeElement = this; },
    setSelectionRange(start, end, direction = "none") { Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction }); },
    setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); this.setSelectionRange(start + text.length, start + text.length); },
    addEventListener(type, listener, capture) {
      if (type === "beforeinput") assert.equal(capture, true, "observe before preexisting bubble cancellation");
      listeners.set(type, listener);
    },
    removeEventListener(type) { listeners.delete(type); },
    dispatchEvent(event) { listeners.get(event.type)?.(event); },
  };
  globalThis.document = { activeElement: null, execCommand: () => false };
  t.after(() => { if (prior) Object.defineProperty(globalThis, "document", prior); else delete globalThis.document; });
  const state = { current: true, reveal() {} };
  return { prompt, state, edit: (overrides = {}) => editDraft(prompt,
    { source: "alpha beta", start: 0, end: 5, text: "gamma", ...overrides },
    { current: () => state.current, reveal: () => state.reveal() }),
  };
}
test("portable replacement is one range edit with an input notification", t => {
  const f = fixture(t); let inputs = 0;
  f.prompt.dispatchEvent = event => { if (event.type === "input") inputs++; };
  assert.deepEqual(f.edit(), { kind: "applied" });
  assert.equal(f.prompt.value, "gamma beta"); assert.equal(inputs, 1);
  assert.equal(f.prompt.selectionStart, 5);
});
test("invalid half-open ranges and oversized text refuse without moving the caret", t => {
  const f = fixture(t);
  for (const range of [{ start: -1 }, { start: 6, end: 3 }, { end: 99 }, { start: 0.5 }, { text: "x".repeat(65537) }]) {
    assert.equal(f.edit(range).kind, "refused");
    assert.equal(f.prompt.value, "alpha beta");
    assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection], [1, 3, "backward"]);
  }
});
test("canceled native editing restores only its owned temporary range and never falls back", t => {
  const f = fixture(t);
  document.execCommand = () => { const e = new Event("beforeinput", { cancelable: true }); e.preventDefault(); f.prompt.dispatchEvent(e); return false; };
  f.prompt.setRangeText = () => assert.fail("canceled edit must not fall back");
  assert.equal(f.edit().kind, "refused");
  assert.equal(f.prompt.value, "alpha beta");
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection], [1, 3, "backward"]);
});

test("a captured event remains canceled when a later bubble handler stops propagation", t => {
  const f = fixture(t);
  document.execCommand = () => {
    const event = new Event("beforeinput", { cancelable: true });
    f.prompt.dispatchEvent(event); // capture observer runs before bubble handlers
    event.preventDefault(); event.stopImmediatePropagation();
    return false;
  };
  f.prompt.setRangeText = () => assert.fail("canceled event must not reach fallback");
  assert.equal(f.edit().kind, "refused");
  assert.equal(f.prompt.value, "alpha beta");
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection], [1, 3, "backward"]);
});

test("explicit preflight cancellation and newer handler state prevent any native command", t => {
  const f = fixture(t);
  document.execCommand = () => assert.fail("preflight must finish before native editing");
  f.prompt.dispatchEvent = event => {
    assert.equal(event.type, "beforeinput"); assert.equal(event.inputType, "insertReplacementText");
    assert.equal(event.data, "gamma"); assert.ok(event.bubbles && event.cancelable);
    event.preventDefault(); event.stopImmediatePropagation();
  };
  assert.equal(f.edit().kind, "refused");
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection], [1, 3, "backward"]);
  f.prompt.dispatchEvent = () => { f.prompt.value = "new preflight draft"; f.prompt.setSelectionRange(2, 2); };
  assert.equal(f.edit().kind, "superseded");
  assert.equal(f.prompt.value, "new preflight draft"); assert.equal(f.prompt.selectionStart, 2);
});
test("reveal, focus and notification reentrancy preserve newer state", t => {
  const f = fixture(t);
  f.state.reveal = () => { f.prompt.value = "newer"; };
  assert.equal(f.edit().kind, "superseded"); assert.equal(f.prompt.value, "newer");
  f.prompt.value = "alpha beta"; f.state.reveal = () => {};
  f.prompt.focus = () => { document.activeElement = f.prompt; f.prompt.setSelectionRange(7, 7); };
  assert.equal(f.edit().kind, "superseded"); assert.equal(f.prompt.selectionStart, 7);
  f.prompt.focus = () => { document.activeElement = f.prompt; };
  f.prompt.dispatchEvent = event => { if (event.type === "input") f.prompt.value = "handler draft"; };
  assert.equal(f.edit().kind, "superseded"); assert.equal(f.prompt.value, "handler draft");
});

test("selection-only handlers supersede without restoring over their range or direction", t => {
  const f = fixture(t);
  document.execCommand = () => {
    f.prompt.selectionDirection = "backward";
    const event = new Event("beforeinput", { cancelable: true }); event.preventDefault();
    f.prompt.dispatchEvent(event); return false;
  };
  assert.equal(f.edit().kind, "superseded");
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection], [0, 5, "backward"]);
  document.execCommand = () => false;
  f.prompt.dispatchEvent = event => { if (event.type === "input") f.prompt.setSelectionRange(2, 4, "backward"); };
  assert.equal(f.edit().kind, "superseded");
  assert.equal(f.prompt.value, "gamma beta");
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection], [2, 4, "backward"]);
});
