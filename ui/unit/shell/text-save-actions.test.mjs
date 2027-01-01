import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { toastSpy } from "./toast-spy.mjs";

// One bundle preserves the shared single-flight state across both save owners.
const { outputFiles } = await build({
  stdin: { contents: 'export * from "./shell/text-save-actions"; export * from "./shell/save-text";',
    resolveDir: fileURLToPath(new URL("../../src/", import.meta.url)), loader: "ts" },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { saveTextButton, textSaveActions, textSaveNotice } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

class Node {
  constructor(tag = "div") { this.tag = tag; }
  children = []; listeners = new Map(); parentElement = null; hidden = false; inert = false;
  append(child) { child.remove(); child.parentElement = this; this.children.push(child); }
  remove() {
    if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  get isConnected() { return document.body.contains(this); }
  closest(selector) {
    if (selector === "button" && this.tag === "button") return this;
    if (selector === "[hidden], [inert]" && (this.hidden || this.inert)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
  checkVisibility() { return this.isConnected && !this.closest("[hidden], [inert]"); }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
}
class Button extends Node { constructor() { super("button"); } }

function fixture(t) {
  const names = ["window", "document", "Element", "HTMLButtonElement"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const calls = [], a = toastSpy(), b = toastSpy();
  let handler = async () => ({ kind: "writeFailed" });
  Object.assign(globalThis, {
    Element: Node, HTMLButtonElement: Button,
    document: { body: new Node("body"), createElement: () => new Button() },
    window: { __TAURI_INTERNALS__: { invoke(command, args) { calls.push({ command, args }); return handler(); } } },
  });
  const root = new Node("main"); document.body.append(root);
  const code = textSaveActions(root, a.toasts), conversation = textSaveNotice(b.toasts);
  t.after(() => {
    code.clear(); conversation.clear();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  });
  return { root, code, conversation, calls, a, b,
    handler(next) { handler = next; },
    button(copy = { text: "雪\r\n\ttrailing  ", suggestedName: "code.ts" }) {
      const button = saveTextButton(copy); root.append(button); return button;
    },
    click(button, extra = {}) { root.listeners.get("click")({ target: button, defaultPrevented: false, ...extra }); },
  };
}

test("registered immutable code survives DOM changes and explicit retry; copied markup grants no save", async t => {
  const f = fixture(t), copy = { text: "雪\r\n\ttrailing  ", suggestedName: "code.ts" }, button = f.button(copy);
  copy.text = "mutated argument"; button.textContent = "mutated DOM";
  f.click(new Button()); f.click(button, { defaultPrevented: true });
  assert.equal(f.calls.length, 0);
  f.click(button); await setImmediate();
  assert.deepEqual(f.calls[0].args, { text: "雪\r\n\ttrailing  ", suggestedName: "code.ts" });
  assert.match(f.a.notice.textContent, /Could not save/);
  f.a.notice.children[1].onclick(); await setImmediate();
  assert.deepEqual(f.calls[1], f.calls[0]);
});

test("selection, visibility and snapshot retirement cannot revive late results or settled retries", async t => {
  const f = fixture(t), button = f.button();
  for (const change of ["selection", "hidden", "inert", "snapshot"]) {
    let finish;
    f.handler(() => new Promise(resolve => { finish = resolve; }));
    f.click(button);
    if (change === "selection") { f.code.clear(); button.remove(); f.root.append(button); }
    if (change === "hidden" || change === "inert") { f.root[change] = true; f.code.sync(); f.root[change] = false; }
    if (change === "snapshot") { button.remove(); f.code.sync(); f.root.append(button); }
    finish({ kind: "writeFailed" }); await setImmediate();
    assert.equal(f.a.notice.hidden, true, change);
  }
  f.handler(async () => ({ kind: "writeFailed" }));
  f.click(button); await setImmediate();
  const stale = f.a.notice.children[1].onclick, before = f.calls.length;
  f.root.inert = true; f.code.sync(); f.root.inert = false;
  stale(); await setImmediate();
  assert.equal(f.calls.length, before);
  assert.equal(f.a.notice.hidden, true);
});

test("old code cleanup cannot dismiss or retry a newer conversation export", async t => {
  const f = fixture(t), button = f.button();
  f.click(button); await setImmediate();
  const stale = f.a.notice.children[1].onclick;
  await f.conversation.save({ text: "conversation", suggestedName: "conversation.md" });
  button.remove(); f.code.sync(); f.code.clear(); stale();
  assert.equal(f.b.notice.hidden, false);
  f.b.notice.children[1].onclick(); await setImmediate();
  assert.deepEqual(f.calls.map(call => call.args.text), ["雪\r\n\ttrailing  ", "conversation", "conversation"]);
});

test("global busy preserves code ownership even while an explicit retry is pending", async t => {
  const f = fixture(t), first = f.button(), second = f.button({ text: "second", suggestedName: "code.txt" });
  f.click(first); await setImmediate();
  let finish;
  f.handler(() => new Promise(resolve => { finish = resolve; }));
  f.a.notice.children[1].onclick();
  f.click(second);
  await f.conversation.save({ text: "conversation", suggestedName: "conversation.md" });
  assert.equal(f.calls.length, 2);
  assert.match(f.a.notice.textContent, /Choose where/);
  finish({ kind: "writeFailed" }); await setImmediate();
  assert.match(f.a.notice.textContent, /Could not save/);
  f.handler(async () => ({ kind: "saved" }));
  f.a.notice.children[1].onclick(); await setImmediate();
  assert.equal(f.calls[2].args.text, "雪\r\n\ttrailing  ");
});
