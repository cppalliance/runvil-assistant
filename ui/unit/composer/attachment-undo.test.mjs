import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { attachmentUndo } = await loadSource("composer/attachment-undo.ts");
class Node {
  children = [];
  append(...items) { this.children.push(...items); }
  after(item) { this.notice = item; }
  focus() { document.activeElement = this; }
}
const image = { name: "screen.png", payload: { kind: "image", data: "data:image/png;base64,exact" }, size: 8 };
const text = { name: "notes.txt", payload: { kind: "toolFile", name: "notes.txt", text: "Original shared snapshot" }, size: 24 };
function fixture(t, files = [image, text]) {
  const prior = globalThis.document;
  globalThis.document = { createElement: () => new Node() };
  t.after(() => { if (prior) globalThis.document = prior; else delete globalThis.document; });
  const selected = new Node(), prompt = Object.assign(new Node(), { value: "Current draft", selectionStart: 2, selectionEnd: 6 });
  const chat = { selection: { kind: "ready", files }, text: "Current draft", quotes: ["Quote"], model: "Chosen model" };
  const state = { chat, writable: true, canUndo: true };
  let ui, refreshed = 0;
  ui = attachmentUndo(selected, prompt, {
    current: () => state.chat, writable: () => state.writable, canUndo: () => state.writable && state.canUndo,
    refresh: () => { refreshed++; ui.sync(); },
  });
  const [label, undo, dismiss] = selected.notice.children;
  return { ui, chat, state, prompt, notice: selected.notice, label, undo, dismiss, refreshed: () => refreshed };
}

test("Undo restores exact objects and order without replacing text, selection, quotes or model choices", t => {
  const f = fixture(t), before = f.chat.selection.files;
  f.ui.change([text], image);
  assert.equal(f.notice.hidden, false); assert.equal(f.label.textContent, "Removed screen.png");
  f.prompt.value = f.chat.text = "A newer draft";
  f.undo.onclick();
  assert.equal(f.chat.selection.files, before);
  assert.deepEqual(f.chat.selection.files, [image, text]);
  assert.deepEqual([f.chat.text, f.prompt.value, f.prompt.selectionStart, f.prompt.selectionEnd], ["A newer draft", "A newer draft", 2, 6]);
  assert.deepEqual(f.chat.quotes, ["Quote"]); assert.equal(f.chat.model, "Chosen model");
  assert.equal(f.notice.hidden, true); assert.equal(document.activeElement, f.prompt);
});

test("only the last removal is retained and explicit dismiss or send/queue lifecycle clear releases it", t => {
  const f = fixture(t);
  f.ui.change([text], image); f.ui.change([], text);
  assert.equal(f.chat.selection, undefined);
  f.undo.onclick(); assert.deepEqual(f.chat.selection.files, [text]);
  f.ui.change([], text); f.dismiss.onclick(); f.undo.onclick();
  assert.equal(f.chat.selection, undefined); assert.equal(f.notice.hidden, true);
  f.chat.selection = { kind: "ready", files: [image] };
  f.ui.change([], image); f.ui.clear(); f.undo.onclick();
  assert.equal(f.chat.selection, undefined); assert.equal(f.label.textContent, "");
});

test("changed chat, replacement selection, read failure and text restoration cannot resurrect removed content", t => {
  const f = fixture(t);
  f.ui.change([text], image);
  const original = f.chat.selection;
  f.state.chat = { selection: original }; f.ui.sync(); f.undo.onclick();
  assert.equal(f.state.chat.selection, original); assert.equal(f.notice.hidden, true);
  f.state.chat = f.chat; f.chat.selection = { kind: "ready", files: [image, text] };
  f.ui.change([text], image);
  f.chat.selection = { kind: "reading", files: [text] }; f.ui.sync(); f.undo.onclick();
  assert.equal(f.chat.selection.kind, "reading"); assert.equal(f.notice.hidden, true);
  for (const kind of ["reading", "failed"]) {
    f.chat.selection = { kind, files: [image, text] };
    f.ui.change([text], image); assert.equal(f.notice.hidden, true);
  }
  f.chat.selection = { kind: "ready", files: [image, text] };
  f.ui.change([image]); // Show in text field and error dismissal do not identify a removal.
  assert.equal(f.notice.hidden, true);
});

test("admission uncertainty disables Undo and stale activation cannot alter the selected contents", t => {
  const f = fixture(t); f.ui.change([text], image);
  const after = f.chat.selection;
  f.state.canUndo = false; f.ui.sync();
  assert.equal(f.undo.disabled, true); f.undo.onclick(); assert.equal(f.chat.selection, after);
  f.state.canUndo = true; f.state.writable = false; f.ui.sync();
  f.undo.onclick(); f.ui.change([], text); assert.equal(f.chat.selection, after);
  f.state.writable = true; f.ui.sync(); f.undo.onclick();
  assert.deepEqual(f.chat.selection.files, [image, text]);
});

test("removeAll restores the original array, object identities and sharing modes while keeping later draft edits", t => {
  const inline = { name: "inline.txt", payload: { kind: "text", name: "inline.txt", text: "Inline snapshot" }, size: 15 };
  const f = fixture(t, [image, text, inline]);
  f.chat.plugins = ["chosen-plugin"]; f.chat.instructions = { path: "AGENTS.md", text: "Instructions" };
  const original = f.chat.selection, quotes = f.chat.quotes, plugins = f.chat.plugins, instructions = f.chat.instructions;
  f.ui.removeAll(f.chat, original);
  assert.equal(f.chat.selection, undefined); assert.equal(f.notice.hidden, false);
  assert.equal(f.label.textContent, "Removed all attachments");
  assert.deepEqual([f.prompt.value, f.prompt.selectionStart, f.prompt.selectionEnd], ["Current draft", 2, 6]);
  f.prompt.value = f.chat.text = "Edited after removal";
  f.prompt.selectionStart = 4; f.prompt.selectionEnd = 12; f.prompt.selectionDirection = "backward";
  f.undo.onclick();
  assert.equal(f.chat.selection.files, original.files);
  for (let i = 0; i < original.files.length; i++) assert.equal(f.chat.selection.files[i], original.files[i]);
  assert.deepEqual([f.prompt.value, f.chat.text, f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection],
    ["Edited after removal", "Edited after removal", 4, 12, "backward"]);
  assert.equal(f.chat.quotes, quotes); assert.equal(f.chat.plugins, plugins); assert.equal(f.chat.instructions, instructions);
  assert.equal(f.refreshed(), 2); assert.equal(document.activeElement, f.prompt);
});

test("every rejected removeAll preserves the current draft and valid earlier Undo", t => {
  const f = fixture(t, [image, text, image]);
  f.ui.change([text, image], image);
  const current = f.chat.selection;
  const rejected = [
    () => f.ui.removeAll({ selection: current }, current),
    () => f.ui.removeAll(f.chat, { kind: "ready", files: current.files }),
    () => { f.state.writable = false; f.ui.removeAll(f.chat, current); f.state.writable = true; },
  ];
  for (const reject of rejected) {
    reject();
    assert.equal(f.chat.selection, current); assert.equal(f.refreshed(), 1);
    assert.equal(f.notice.hidden, false); assert.equal(f.label.textContent, "Removed screen.png");
  }
  f.undo.onclick(); assert.deepEqual(f.chat.selection.files, [image, text, image]);
  for (const selection of [
    { kind: "ready", files: [] }, { kind: "ready", files: [image] },
    { kind: "reading", files: [image, text] }, { kind: "failed", files: [image, text], message: "Failed" },
  ]) {
    f.chat.selection = selection;
    f.ui.removeAll(f.chat, selection);
    assert.equal(f.chat.selection, selection); assert.equal(f.refreshed(), 2);
  }
});

test("bulk removal shares single-removal expiry, locking and latest-removal ownership", t => {
  const f = fixture(t, [image, text, image]);
  f.ui.change([text, image], image);
  f.ui.removeAll(f.chat, f.chat.selection);
  f.state.writable = false; f.ui.sync(); f.undo.onclick();
  assert.equal(f.undo.disabled, true); assert.equal(f.chat.selection, undefined);
  f.state.writable = true; f.ui.sync(); f.undo.onclick();
  assert.deepEqual(f.chat.selection.files, [text, image]);
  for (const expire of [
    () => f.ui.clear(),
    () => f.dismiss.onclick(),
    () => { f.state.chat = {}; f.ui.sync(); f.state.chat = f.chat; },
    () => { f.chat.selection = { kind: "reading", files: [] }; f.ui.sync(); },
    () => { f.ui.change([image, text]); },
  ]) {
    f.chat.selection = { kind: "ready", files: [image, text] };
    f.ui.removeAll(f.chat, f.chat.selection); expire();
    const after = f.chat.selection;
    f.undo.onclick(); assert.equal(f.chat.selection, after); assert.equal(f.notice.hidden, true);
  }
});
