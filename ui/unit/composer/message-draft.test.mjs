import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { messageDraftButton, messageDrafts } = await loadSource("composer/message-draft.ts");

class Node {
  parentElement = null; children = []; listeners = new Map(); attributes = new Map();
  hidden = false; disabled = false; textContent = "";
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  remove() { this.parentElement?.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; }
  get isConnected() { return this === document || !!this.parentElement?.isConnected; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  closest() { return this instanceof Button ? this : this.parentElement?.closest() ?? null; }
  checkVisibility() { return !this.hidden && (!this.parentElement || this.parentElement.checkVisibility()); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  addEventListener(type, callback) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(callback); this.listeners.set(type, listeners);
  }
  dispatch(type, event) {
    for (const callback of this.listeners.get(type) ?? []) {
      callback(event); if (event.stopped) break;
    }
  }
}
class Button extends Node {}

beforeEach(t => {
  globalThis.Element = Node;
  globalThis.HTMLButtonElement = Button;
  globalThis.document = Object.assign(new Node(), {
    createElement: tag => tag === "button" ? new Button() : new Node(),
    createElementNS: () => new Node(),
  });
  t.after(() => { delete globalThis.Element; delete globalThis.HTMLButtonElement; delete globalThis.document; });
});

function setup(text = "Original text") {
  const transcript = new Node(), editor = new Node(), calls = [];
  document.append(transcript, editor);
  const button = messageDraftButton(text);
  if (button) transcript.append(button);
  messageDrafts(transcript, value => { calls.push(value); editor.textContent = value; });
  function event(type, target = button, values = {}) {
    const event = { target, key: "", repeat: false, isComposing: false, defaultPrevented: false,
      ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...values };
    document.dispatch(type, event);
    if (!event.stopped && transcript.contains(target)) transcript.dispatch(type, event);
    return event;
  }
  return { transcript, editor, button, calls, event };
}

test("binds exact original text, including whitespace and literal references, rather than rendered content", () => {
  const original = "  Keep\r\n@/project/a.txt\t `literal` \n";
  const view = setup(original);
  view.button.textContent = "rendered annotation";
  view.event("click", view.button.children[0].children[0]);
  assert.deepEqual(view.calls, [original]);
  assert.equal(view.button.attributes.get("aria-label"), "Use text in new chat");
  assert.equal(view.button.type, "button");
  assert.equal(view.editor.textContent, original);
});

test("no action is created for empty or whitespace-only attachment prompts", () => {
  for (const text of ["", " \r\n\t", "\u0085\u00a0"]) assert.equal(messageDraftButton(text), undefined);
});

test("Enter creates once and suppresses transferred repeats until release, without consuming subsequent input", () => {
  const view = setup();
  const first = view.event("keydown", view.button, { key: "Enter" });
  assert.equal(first.defaultPrevented, true);
  assert.deepEqual(view.calls, ["Original text"]);
  view.button.remove();
  for (let index = 0; index < 3; index++) {
    const repeat = view.event("keydown", view.editor, { key: "Enter", repeat: true });
    assert.equal(repeat.defaultPrevented, true);
    assert.equal(repeat.stopped, true);
  }
  assert.equal(view.editor.textContent, "Original text");
  view.event("keyup", view.editor, { key: "Enter" });
  assert.equal(view.event("keydown", view.editor, { key: "Enter" }).defaultPrevented, false);
  assert.deepEqual(view.calls, ["Original text"]);
});

test("guarded Enter cannot activate and Space retains native keyup click activation", () => {
  const view = setup();
  for (const values of [{ repeat: true }, { isComposing: true }, { defaultPrevented: true },
    { ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
    view.event("keydown", view.button, { key: "Enter", ...values });
  }
  assert.deepEqual(view.calls, []);
  assert.equal(view.event("keydown", view.button, { key: " " }).defaultPrevented, false);
  view.event("keyup", view.button, { key: " " });
  assert.deepEqual(view.calls, []);
  view.event("click", view.button, { detail: 0 });
  assert.deepEqual(view.calls, ["Original text"]);
});

test("detached, hidden, disabled, unrelated and already-consumed sources cannot create drafts", () => {
  const view = setup();
  view.event("click", view.button, { defaultPrevented: true });
  view.button.disabled = true; view.event("click"); view.button.disabled = false;
  view.transcript.hidden = true; view.event("click"); view.transcript.hidden = false;
  const unrelated = new Button(); view.transcript.append(unrelated); view.event("click", unrelated);
  view.button.remove();
  view.transcript.dispatch("click", { target: view.button });
  const other = new Node(); document.append(other); other.append(view.button);
  view.transcript.dispatch("click", { target: view.button });
  assert.deepEqual(view.calls, []);
  view.button.remove(); view.transcript.append(view.button); view.event("click");
  assert.deepEqual(view.calls, ["Original text"]);
});
