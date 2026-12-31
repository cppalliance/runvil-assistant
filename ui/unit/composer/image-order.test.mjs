import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { imageOrder } = await loadSource("composer/image-order.ts");
const image = data => ({ name: "same.png", payload: { kind: "image", data }, size: 8 });
const text = kind => ({ name: kind + ".txt", payload: { kind, name: kind + ".txt", text: "Exact contents" }, size: 14 });
function fixture(files) {
  const chat = { text: "Keep draft", quotes: ["Quote"], selection: { kind: "ready", files } };
  const state = { chat, writable: true };
  let images, buttons, focused, changes = 0;
  const render = () => {
    images = state.chat.selection.files.filter(file => file.payload.kind === "image")
      .map(file => ({ src: file.payload.data, visible: true, checkVisibility() { return this.visible; } }));
    buttons = images.map((_, index) => ({ focus() { focused = index; } }));
  };
  render();
  const root = {
    contains: node => images.includes(node),
    querySelectorAll: selector => selector.endsWith(" img") ? images : buttons,
  };
  const actions = imageOrder(root, () => state.chat, () => state.writable, files => {
    changes++; state.chat.selection = { kind: "ready", files }; render();
  });
  return { state, chat, actions, image: i => images[i], focused: () => focused, changes: () => changes, render };
}

test("move exact images across image slots while retaining text snapshots, share modes and draft state", () => {
  const a = image("first"), b = image("second"), c = image("third"), inline = text("text"), request = text("toolFile");
  const f = fixture([inline, a, request, b, c]);
  const first = f.actions(f.image(0));
  assert.equal(first.earlier, undefined);
  first.later();
  assert.deepEqual(f.chat.selection.files, [inline, b, request, a, c]);
  assert.equal(f.chat.selection.files[3], a); assert.equal(f.focused(), 1);
  assert.deepEqual([f.chat.text, f.chat.quotes], ["Keep draft", ["Quote"]]);
  first.later(); assert.equal(f.changes(), 1, "An old menu cannot move a newly rendered draft");
  f.actions(f.image(1)).earlier();
  assert.deepEqual(f.chat.selection.files, [inline, a, request, b, c]);
  assert.equal(f.focused(), 0);
  assert.equal(f.actions(f.image(2)).later, undefined);
});

test("a removed, hidden, replaced, locked or different-chat menu cannot reorder current contents", () => {
  for (const invalidate of [
    f => { f.state.writable = false; },
    f => { f.state.chat = { ...f.chat }; },
    f => { f.chat.selection = { ...f.chat.selection }; },
    f => { f.image(0).visible = false; },
    f => { f.render(); },
  ]) {
    const f = fixture([image("first"), image("second")]);
    const menu = f.actions(f.image(0));
    invalidate(f); menu.later();
    assert.equal(f.changes(), 0);
  }
});

test("only a current ready selection with multiple matching image previews offers ordering", () => {
  const f = fixture([image("first"), text("toolFile")]);
  assert.equal(f.actions(f.image(0)), undefined);
  f.chat.selection.files.push(image("second")); f.render();
  assert.equal(f.actions({ src: "first" }), undefined);
  f.image(0).src = "different"; assert.equal(f.actions(f.image(0)), undefined);
  f.render(); f.state.writable = false; assert.equal(f.actions(f.image(0)), undefined);
  f.state.writable = true;
  for (const kind of ["reading", "failed"]) {
    f.chat.selection.kind = kind; assert.equal(f.actions(f.image(0)), undefined);
  }
});
