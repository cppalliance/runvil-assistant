import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { queuedReferenceActions, queuedReferences } = await loadSource("composer/queued-references.ts");
class Node {
  children = []; isConnected = true; classList = { toggle() {} }; attributes = new Map();
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(key, value) { this.attributes.set(key, value); }
  replaceChildren() { for (const node of this.children) node.isConnected = false; this.children = []; }
}

test("reference use preserves newer text, context and plugins and never dispatches", () => {
  const value = { message: { id: "old", text: "Saved <literal> instruction", plugins: ["files"] }, reference: true };
  const chat = { id: "chat", text: "", plugins: ["files"], quotes: [], queue: { references: [value] } };
  const workspace = { active: chat }, calls = [];
  let writable = true, busy = false, review = true, prepared = true, independent = false;
  const actions = queuedReferenceActions(workspace, {
    canReview: () => review, writable: () => writable, busy: () => busy,
    newMessageProblem: target => independent ? "Review or dismiss the saved composer message first."
      : target.text || target.selection || target.quotes.length || target.mcp || target.instructions ? "Keep or clear the current contents" : "",
    prepareNew() { calls.push("identity"); return prepared; },
    dismiss(thread, id) { calls.push(["dismiss", thread, id]); return true; },
    restore(target, text) { calls.push(["restore", text]); target.text = text; },
  });
  for (const [field, entry] of [["text", "Newer"], ["selection", {}], ["quotes", ["quote"]], ["mcp", "mcp"], ["instructions", {}], ["plugins", []]]) {
    const prior = chat[field]; chat[field] = entry;
    assert.equal(actions.canUse(value), false, field); actions.use(value);
    assert.deepEqual(calls, []); chat[field] = prior;
  }
  writable = false; actions.use(value); writable = true;
  busy = true; actions.use(value); busy = false;
  review = false; actions.use(value); review = true;
  assert.deepEqual(calls, []);
  independent = true;
  assert.equal(actions.canUse(value), false);
  assert.match(actions.useProblem(value), /saved composer message/);
  actions.use(value); assert.deepEqual(calls, []);
  independent = false;
  prepared = false; actions.use(value);
  assert.deepEqual(calls, ["identity"], "Independent saved idle text must refuse new use without dismissal");
  prepared = true; calls.length = 0;
  assert.equal(actions.canUse(value), true); actions.use(value);
  assert.deepEqual(calls, ["identity", ["dismiss", "chat", "old"], ["restore", value.message.text]]);
  assert.deepEqual(chat.plugins, ["files"]);
  workspace.active = { ...chat, text: "", id: "another", queue: { references: [] } };
  actions.use(value); actions.dismiss(value);
  assert.equal(calls.length, 3, "Captured actions cannot affect a different chat");
});

test("reference controls render literal text and recheck guards after stale or held activation", t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => new Node(), createElementNS: () => new Node() } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "document", previous); else delete globalThis.document; });
  const host = new Node(), calls = [];
  let allowed = true;
  const show = queuedReferences(host, { canUse: () => allowed, canDismiss: () => allowed, useProblem: () => allowed ? "" : "Review or dismiss the saved composer message first.",
    use: value => calls.push(["use", value.message.id]), dismiss: value => calls.push(["dismiss", value.message.id]) });
  const values = [{ message: { id: "a", text: "<script>literal</script>", plugins: null }, reference: true }];
  show(values);
  const [label, text, plugins, copy, use, dismiss] = host.children[0].children;
  assert.match(label.textContent, /may already have been sent or removed/);
  assert.equal(text.textContent, values[0].message.text);
  assert.equal(plugins.textContent, "Plugins: All");
  assert.equal(copy.attributes.get("aria-label"), "Copy saved queued message");
  use.onclick(); assert.deepEqual(calls, [["use", "a"]]);
  allowed = false; show(values); assert.equal(use.disabled, true); use.onclick(); dismiss.onclick();
  assert.match(host.children[0].children.at(-1).textContent, /saved composer message/);
  allowed = true; show([]); use.onclick(); dismiss.onclick();
  assert.equal(calls.length, 1);
  for (const [selection, label] of [[[], "None"], [["<literal-plugin>", "files"], "<literal-plugin>, files"]]) {
    show([{ message: { ...values[0].message, plugins: selection }, reference: true }]);
    assert.equal(host.children[0].children[2].textContent, "Plugins: " + label);
    assert.equal(host.children[0].children[2].children.length, 0, "Names are text, not markup or enable actions");
  }
});
