import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { fileList } = await loadSource("composer/attachment.ts");
class Node {
  constructor(tag = "div") { this.tag = tag; }
  children = []; attributes = new Map(); disabled = false; className = "";
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  querySelector(selector) {
    return all(this).slice(1).find(node => selector.startsWith(".")
      ? node.className.split(" ").includes(selector.slice(1)) : node.tag === selector);
  }
}
class Button extends Node {
  constructor() { super("button"); }
  cloneNode() { return new Button(); }
}
const all = node => [node, ...node.children.filter(child => child instanceof Node).flatMap(all)];
const image = { name: "A.png", size: 8, payload: { kind: "image", data: "data:image/png;base64,exact" } };
const paste = { name: "Pasted text.txt", size: 4, pasted: true, payload: { kind: "text", name: "Pasted text.txt", text: "PAST" } };
function fixture(t) {
  const names = ["document", "HTMLButtonElement", "Image"];
  const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, { HTMLButtonElement: Button, Image: class extends Node { constructor() { super("img"); } },
    document: { createElement: tag => tag === "button" ? new Button() : new Node(tag), createElementNS: (_, tag) => new Node(tag) } });
  t.after(() => { for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  const host = new Node(), template = { content: new Node() }, updates = [], events = [];
  template.content.append(new Button());
  const editor = { value: "012345", selectionStart: 1, selectionEnd: 3,
    setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); },
    dispatchEvent(event) { events.push(event.type); } };
  const state = { writable: true };
  const show = fileList(host, template, editor, () => state.writable, (...args) => updates.push(args));
  const button = label => all(host).find(node => node instanceof Button && node.attributes.get("aria-label") === label);
  return { host, editor, updates, events, state, show, button, restore: () => host.querySelector(".restore-paste") };
}

test("reading disables and guards named edits while previews and explicit batch cancellation remain available", t => {
  const f = fixture(t), files = [image, paste];
  f.show({ kind: "ready", files });
  const oldRemove = f.button("Remove A.png").onclick, oldRestore = f.restore().onclick;
  const reading = { kind: "reading", files }; f.show(reading);
  const remove = f.button("Remove A.png"), restore = f.restore(), cancel = f.button("Cancel reading files");
  assert.equal(remove.disabled, true); assert.equal(restore.disabled, true);
  assert.equal(f.button("Remove pasted text attachment").disabled, true);
  assert.equal(f.button("Open file Pasted text.txt").disabled, false);
  assert.equal(f.host.querySelector(".open-image").disabled, false);
  assert.equal(cancel.disabled, false); assert.equal(cancel.title, "Cancel reading files");
  remove.onclick(); restore.onclick(); oldRemove(); oldRestore();
  assert.deepEqual(f.updates, []); assert.deepEqual(f.events, []); assert.equal(f.editor.value, "012345");
  cancel.onclick(); assert.deepEqual(f.updates, [[files, undefined]]);
  f.updates.length = 0;
  f.state.writable = false; f.show(reading);
  assert.equal(cancel.disabled, true); assert.equal(remove.disabled, true);
  cancel.onclick(); remove.onclick(); restore.onclick(); assert.deepEqual(f.updates, []);
  assert.equal(f.host.querySelector(".open-image").disabled, false);
});

test("readiness restores named edits and retained reading callbacks cannot cancel or edit the replacement", t => {
  const f = fixture(t), files = [image, paste];
  f.show({ kind: "reading", files });
  const cancel = f.button("Cancel reading files").onclick, remove = f.button("Remove A.png").onclick, restore = f.restore().onclick;
  f.show({ kind: "ready", files });
  cancel(); remove(); restore(); assert.deepEqual(f.updates, []); assert.equal(f.editor.value, "012345");
  assert.equal(f.button("Remove A.png").disabled, false); assert.equal(f.restore().disabled, false);
  f.button("Remove A.png").onclick(); assert.deepEqual(f.updates, [[[paste], image]]);
  f.restore().onclick(); assert.equal(f.editor.value, "0PAST345"); assert.deepEqual(f.events, ["input"]);
  assert.deepEqual(f.updates[1], [[image], undefined]);
  f.show(); cancel(); assert.equal(f.updates.length, 2); assert.equal(f.host.hidden, true);
});

test("failed status keeps Dismiss and allows named recovery edits while lock guards still apply", t => {
  const f = fixture(t), files = [image, paste], failed = { kind: "failed", files, message: "Unreadable image" };
  f.show(failed);
  assert.equal(f.button("Cancel reading files"), undefined);
  const dismiss = f.button("Dismiss"), remove = f.button("Remove A.png");
  assert.equal(dismiss.disabled, false); assert.equal(remove.disabled, false); assert.equal(f.restore().disabled, false);
  dismiss.onclick(); assert.deepEqual(f.updates, [[files, undefined]]);
  f.state.writable = false; f.show(failed); f.updates.length = 0;
  dismiss.onclick(); remove.onclick(); f.restore().onclick();
  assert.deepEqual(f.updates, []); assert.equal(f.editor.value, "012345");
});
