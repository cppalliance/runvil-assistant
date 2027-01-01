import { toastSpy } from "./toast-spy.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
const { editMenu } = await loadSource("shell/menus.ts");

function fixture(t) {
  class Input {
    value = "filter text"; selectionStart = 1; selectionEnd = 4;
    isConnected = true; visible = true; disabled = false; readOnly = false; inert = false;
    checkVisibility() { return this.visible; }
    closest() { return this.inert ? {} : null; }
    focus() { document.activeElement = this; }
    select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
  }
  class Textarea extends Input {}
  globalThis.HTMLInputElement = Input;
  globalThis.HTMLTextAreaElement = Textarea;
  const editor = new Textarea(), filter = new Input();
  const { toasts, notice } = toastSpy();
  editor.value = "preserved composer draft";
  const state = { origin: filter, chat: "first", documentText: "", attached: [], undo: 0, useAttachment: false, useQueueUndo: false };
  const operations = [], pending = [], timers = [];
  globalThis.document = {
    activeElement: filter,
    execCommand(operation, _ui, value) { operations.push({ operation, field: document.activeElement, value }); return true; },
  };
  globalThis.window = {
    getSelection: () => ({ toString: () => state.documentText }),
    setTimeout(callback) { timers.push(callback); return timers.length; },
  };
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: {
    readText: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  } } });
  t.after(() => {
    for (const name of ["document", "window", "HTMLInputElement", "HTMLTextAreaElement"]) delete globalThis[name];
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  });
  const items = editMenu(editor, toasts, {
    chatId: () => state.chat,
    attachPaste(text) { state.attached.push(text); return state.useAttachment; },
    undoQueuedEdit() { state.undo++; return state.useQueueUndo; },
  }, () => state.origin);
  const item = label => items().find(candidate => candidate.label === label);
  return {
    editor, filter, notice, state, operations, timers, item,
    run(label) { const action = item(label)?.run; assert.ok(action, label + " is available"); action(); },
    async clipboard(text, failure = false) {
      const request = pending.shift(); assert.ok(request, "clipboard request exists");
      if (failure) request.reject(new Error("unavailable")); else request.resolve(text);
      await setImmediate();
    },
  };
}

test("Edit commands use the captured field and native operations without composer-only hooks", t => {
  const f = fixture(t);
  for (const [label, operation] of [["Cut", "cut"], ["Copy", "copy"], ["Delete", "delete"], ["Undo", "undo"], ["Redo", "redo"]]) {
    document.activeElement = {};
    f.run(label);
    assert.deepEqual(f.operations.at(-1), { operation, field: f.filter, value: undefined });
    assert.equal(document.activeElement, f.filter);
  }
  f.run("Select All");
  assert.deepEqual([f.filter.selectionStart, f.filter.selectionEnd], [0, f.filter.value.length]);
  assert.equal(f.editor.value, "preserved composer draft");
  assert.equal(f.state.undo, 0);
  assert.deepEqual(f.state.attached, []);
});

test("readonly, unavailable and non-text origins never redirect editing into the composer", t => {
  const f = fixture(t);
  f.filter.readOnly = true;
  for (const label of ["Cut", "Paste", "Delete", "Undo", "Redo"]) assert.equal(f.item(label).run, undefined);
  f.run("Copy"); f.run("Select All");
  assert.equal(f.operations[0].field, f.filter);
  for (const property of ["disabled", "inert"]) {
    f.filter[property] = true;
    assert.equal(f.item("Copy").run, undefined); assert.equal(f.item("Select All").run, undefined);
    f.filter[property] = false;
  }
  f.filter.selectionStart = f.filter.selectionEnd;
  assert.equal(f.item("Copy").run, undefined);
  f.state.origin = {};
  for (const label of ["Cut", "Paste", "Delete", "Undo", "Redo", "Select All", "Copy"]) assert.equal(f.item(label).run, undefined);
  f.state.documentText = "selected document text";
  document.activeElement = f.state.origin;
  f.run("Copy");
  assert.equal(f.operations.at(-1).field, f.state.origin);
  f.filter.selectionStart = null;
  f.state.origin = f.filter; f.state.documentText = "";
  assert.equal(f.item("Paste").run, undefined);
});

test("availability is rechecked when a rendered action is chosen", t => {
  const f = fixture(t);
  const cut = f.item("Cut").run, undo = f.item("Undo").run, select = f.item("Select All").run;
  f.filter.readOnly = true;
  cut(); undo();
  assert.deepEqual(f.operations, []);
  f.filter.isConnected = false;
  select();
  assert.deepEqual([f.filter.selectionStart, f.filter.selectionEnd], [1, 4]);
});

test("only composer editing invokes queued-edit Undo and long-paste attachment handling", async t => {
  const f = fixture(t);
  f.state.origin = f.editor; f.state.useQueueUndo = true;
  f.run("Undo");
  assert.equal(f.state.undo, 1); assert.deepEqual(f.operations, []);
  f.state.useQueueUndo = false;
  f.run("Undo");
  assert.equal(f.operations.at(-1).operation, "undo");
  f.state.useAttachment = true;
  f.run("Paste"); await f.clipboard("long composer text");
  assert.deepEqual(f.state.attached, ["long composer text"]);
  assert.equal(f.operations.length, 1);
  f.state.origin = f.filter;
  f.run("Paste"); await f.clipboard("long filter text");
  assert.deepEqual(f.state.attached, ["long composer text"]);
  assert.deepEqual(f.operations.at(-1), { operation: "insertText", field: f.filter, value: "long filter text" });
});

test("clipboard denial is visible without moving focus and retry uses the original field", async t => {
  const f = fixture(t);
  f.run("Paste"); await f.clipboard("", true);
  assert.equal(f.notice.textContent, "Use Ctrl+V to paste into the selected field.");
  assert.equal(document.activeElement, f.filter);
  assert.deepEqual([f.filter.value, f.filter.selectionStart, f.filter.selectionEnd], ["filter text", 1, 4]);
  f.run("Paste");
  assert.equal(f.notice.textContent, "");
  await f.clipboard("replacement");
  assert.deepEqual(f.operations.at(-1), { operation: "insertText", field: f.filter, value: "replacement" });
  f.state.origin = f.editor;
  f.run("Paste"); await f.clipboard("", true);
  assert.equal(f.notice.textContent, "Use Ctrl+V to paste into the message.");
});

test("late clipboard results are discarded after field, selection, context or availability changes", async t => {
  const f = fixture(t);
  const changes = [
    () => { f.filter.value = "edited"; }, () => { f.filter.selectionStart = 0; },
    () => { f.filter.selectionEnd = 7; }, () => { f.state.chat = "second"; },
    () => { document.activeElement = f.editor; }, () => { f.filter.visible = false; },
    () => { f.filter.disabled = true; }, () => { f.filter.inert = true; },
    () => { f.filter.isConnected = false; }, () => { f.filter.readOnly = true; },
  ];
  for (const change of changes) {
    Object.assign(f.filter, { value: "filter text", selectionStart: 1, selectionEnd: 4, visible: true, disabled: false, inert: false, isConnected: true, readOnly: false });
    f.state.chat = "first";
    f.run("Paste"); change(); await f.clipboard("stale");
    assert.deepEqual(f.operations, []);
  }
});

test("a superseded clipboard rejection cannot replace a newer paste result", async t => {
  const f = fixture(t);
  f.run("Paste"); f.run("Paste");
  await f.clipboard("", true);
  assert.equal(f.notice.textContent, "");
  await f.clipboard("latest");
  assert.deepEqual(f.operations, [{ operation: "insertText", field: f.filter, value: "latest" }]);
});

test("opening Edit on another field cannot retarget an earlier clipboard request", async t => {
  const f = fixture(t);
  f.run("Paste");
  f.state.origin = f.editor;
  f.run("Paste");
  await f.clipboard("old filter paste");
  assert.deepEqual(f.operations, []);
  assert.deepEqual(f.state.attached, []);
  await f.clipboard("new composer paste");
  assert.deepEqual(f.operations, [{ operation: "insertText", field: f.editor, value: "new composer paste" }]);
  assert.deepEqual(f.state.attached, ["new composer paste"]);
});
