import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { commandPalette } = await loadSource("shell/command-palette.ts");
const { searchSession } = await loadSource("shell/search-session.ts");
class Children extends Array { item(index) { return this[index] ?? null; } }
class Node {
  children = new Children(); attributes = new Map(); listeners = new Map();
  selectionStart = 0; selectionEnd = 0; selectionDirection = "none";
  value = ""; textContent = ""; hidden = false; isConnected = true;
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Children(...nodes); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  checkVisibility() { return !this.hidden; }
  closest() { return null; }
  setSelectionRange(start, end, direction) { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction; }
  focus() { document.activeElement = this; }
  scrollIntoView() {}
  addEventListener(type, run) { const list = this.listeners.get(type) ?? []; list.push(run); this.listeners.set(type, list); }
  event(type, values = {}) {
    const event = { target: this, isComposing: false, repeat: false, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...values };
    if (this !== document) for (const run of document.listeners.get(type) ?? []) { run(event); if (event.stopped) return event; }
    for (const run of this.listeners.get(type) ?? []) { run(event); if (event.stopped) return event; }
    this['on' + type]?.(event); return event;
  }
}
const options = view => view.results.children.flatMap(group => group.children.slice(1));
let current;
beforeEach(t => {
  globalThis.Node = Node; globalThis.HTMLElement = Node;
  globalThis.HTMLInputElement = Node; globalThis.HTMLTextAreaElement = Node;
  globalThis.document = Object.assign(new Node(), { activeElement: null, createElement: () => new Node(), createElementNS: () => new Node(), querySelector: () => current?.open ? current : null, querySelectorAll: () => current?.open ? [current] : [] });
  t.after(() => { delete globalThis.Node; delete globalThis.HTMLElement; delete globalThis.HTMLInputElement; delete globalThis.HTMLTextAreaElement; delete globalThis.document; current = undefined; });
});
function setup(entries) {
  const input = new Node(), results = new Node(), empty = new Node(), close = new Node(), prompt = new Node();
  prompt.value = "Do not send"; prompt.selectionStart = 3; prompt.selectionEnd = 8; prompt.focus();
  const dialog = new Node(); dialog.open = false;
  const scopeButtons = () => dialog.children.at(-1)?.children ?? [];
  dialog.querySelector = selector => selector === '[aria-label="Search scope"] button' ? scopeButtons()[0]
    : ({ input, button: close, '[role="listbox"]': results, '[role="status"]': empty })[selector];
  dialog.querySelectorAll = scopeButtons;
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; }; current = dialog;
  dialog.append(input, close, results, empty);
  const otherDialog = new Node(), otherInput = new Node();
  otherDialog.querySelector = () => new Node();
  const session = searchSession({ actions: commandPalette(dialog, entries),
    chats: { dialog: otherDialog, input: otherInput, begin() {}, enter() {}, leave() {} } }, prompt);
  const open = () => session.open("actions");
  return { input, results, empty, close, prompt, dialog, open, scopeButtons, flush: () => dialog.onclose() };
}

test("filter and arrows work; IME and held Enter cannot dispatch; handoff waits for close", () => {
  const calls = [];
  const view = setup(() => [
    { id: "first", title: "First action", run: () => calls.push("first") },
    { id: "settings", title: "Settings", keys: "Ctrl+,", run: () => calls.push(view.dialog.open ? "stacked" : "settings") },
    { id: "unavailable", title: "Unavailable", run: undefined },
  ]);
  view.open(); assert.equal(options(view).length, 2);
  view.input.event("keydown", { key: "ArrowDown" });
  assert.equal(options(view)[1].attributes.get("aria-selected"), "true");
  view.input.value = "sett"; view.input.event("input"); assert.equal(options(view).length, 1);
  view.input.event("compositionstart"); view.input.event("keydown", { key: "Enter", isComposing: true });
  assert.equal(view.dialog.open, true); assert.deepEqual(calls, []);
  view.input.event("compositionend"); view.input.event("keydown", { key: "Enter", repeat: true });
  assert.equal(view.dialog.open, true);
  view.input.event("keydown", { key: "Enter" }); assert.equal(view.dialog.open, false); assert.deepEqual(calls, []);
  view.flush(); assert.deepEqual(calls, ["settings"]);
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  document.event("keyup", { key: "Enter" });
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, false);
  view.flush(); assert.deepEqual(calls, ["settings"]);
});

test("availability is checked at selection and close; cancel preserves draft and focus", () => {
  let enabled = true, calls = 0;
  const view = setup(() => [{ id: "model", title: "Choose model", run: enabled ? () => { calls++; } : undefined }]);
  view.open(); enabled = false; view.input.event("keydown", { key: "Enter" });
  assert.equal(view.dialog.open, true); assert.equal(options(view).length, 0); assert.equal(calls, 0);
  view.close.onclick(); view.flush(); assert.equal(document.activeElement, view.prompt);
  assert.deepEqual([view.prompt.value, view.prompt.selectionStart, view.prompt.selectionEnd], ["Do not send", 3, 8]);
  enabled = true; view.open(); view.input.event("keydown", { key: "Enter" }); enabled = false; view.flush();
  assert.equal(calls, 0); assert.equal(document.activeElement, view.prompt);
  current = { open: true }; view.open(); assert.equal(view.dialog.open, false);
});

test("selected handoff restores the opening editable selection once before its callback", () => {
  const selections = [];
  const view = setup(() => [{ id: "next", title: "Next dialog", run() {
    selections.push([document.activeElement, view.prompt.selectionStart, view.prompt.selectionEnd]);
  } }]);
  view.open(); view.input.event("keydown", { key: "Enter" });
  // Model native close returning focus but resetting the editable range.
  view.prompt.focus(); view.prompt.setSelectionRange(0, 0, "none");
  view.flush();
  assert.deepEqual(selections, [[view.prompt, 3, 8]]);
  view.prompt.setSelectionRange(1, 2, "forward"); view.flush();
  assert.deepEqual([view.prompt.selectionStart, view.prompt.selectionEnd], [1, 2]);
  assert.equal(selections.length, 1);
});

test("selected handoff preserves changed, disconnected or unavailable fields", () => {
  for (const outcome of ["changed", "disconnected", "inert"]) {
    let called = 0;
    const view = setup(() => [{ id: "next", title: "Next dialog", run: () => { called++; } }]);
    view.open(); view.input.event("keydown", { key: "Enter" });
    view.prompt.focus(); view.prompt.setSelectionRange(0, 0, "none");
    if (outcome === "changed") view.prompt.value = "New text";
    if (outcome === "disconnected") view.prompt.isConnected = false;
    if (outcome === "inert") view.prompt.closest = () => view.prompt;
    view.flush();
    assert.deepEqual([view.prompt.selectionStart, view.prompt.selectionEnd], [0, 0], outcome);
    assert.equal(document.activeElement, view.prompt);
    assert.equal(called, 1);
  }
});


test("groups stay outside selection; literal matching and list Home/End preserve input editing", () => {
  const view = setup(() => [
    { id: "settings", title: "Settings <literal>", group: "Configure", run() {} },
    { id: "new", title: "New chat", group: "Chat", run() {} },
  ]);
  view.open();
  assert.deepEqual(Array.from(view.results.children, node => node.attributes.get("aria-label")), ["Chat", "Configure"]);
  assert.equal(options(view)[0].attributes.get("aria-selected"), "true");
  assert.equal(view.input.event("keydown", { key: "End" }).prevented, false);
  view.input.event("keydown", { key: "Tab" });
  assert.equal(document.activeElement, view.results);
  view.results.event("keydown", { key: "End" });
  assert.equal(options(view)[1].attributes.get("aria-selected"), "true");
  view.results.event("keydown", { key: "Home" });
  assert.equal(options(view)[0].attributes.get("aria-selected"), "true");
  view.results.event("keydown", { key: "Tab", shiftKey: true });
  assert.equal(document.activeElement, view.input);
  view.input.event("keydown", { key: "Tab" });
  view.results.event("keydown", { key: "Tab" });
  assert.equal(document.activeElement, view.close);
  view.close.event("keydown", { key: "Tab" });
  assert.equal(document.activeElement, view.scopeButtons()[0]);
  view.dialog.event("keydown", { key: "Tab", target: view.scopeButtons()[1] });
  assert.equal(document.activeElement, view.input);
  view.input.event("keydown", { key: "Tab", shiftKey: true });
  assert.equal(document.activeElement, view.scopeButtons()[1]);
  view.close.event("keydown", { key: "Tab", shiftKey: true });
  assert.equal(document.activeElement, view.results);
  view.input.value = "<literal>"; view.input.event("input");
  assert.deepEqual(Array.from(options(view)[0].children[1].children, node => node.textContent), ["Settings ", "<literal>", ""]);
});

test("stale rows cannot execute after filter or retarget an identical label", () => {
  let id = "a", calls = 0;
  const view = setup(() => [{ id, title: "Rename chat", run: () => { calls++; } }]);
  view.open(); const stale = options(view)[0];
  view.input.value = "missing"; view.input.event("input"); stale.onclick();
  assert.equal(calls, 0); assert.equal(view.dialog.open, true);
  view.input.value = "rename"; view.input.event("input"); id = "b";
  view.input.event("keydown", { key: "Enter" });
  assert.equal(view.input.value, "rename");
  view.input.event("keydown", { key: "Enter" });
  assert.equal(view.dialog.open, true); assert.equal(calls, 0);
  view.input.event("keydown", { key: "ArrowDown" });
  view.input.event("keydown", { key: "Enter" }); view.flush();
  assert.equal(calls, 1);
});
