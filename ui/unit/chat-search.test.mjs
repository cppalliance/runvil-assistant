import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./load-source.mjs";
const { chatSearch } = await loadSource("chat-search.ts");
class Nodes extends Array { item(index) { return this[index] ?? null; } }
class Node {
  children = new Nodes(); attrs = new Map(); listeners = new Map(); value = "";
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = new Nodes(...nodes); }
  setAttribute(key, value) { this.attrs.set(key, value); }
  removeAttribute(key) { this.attrs.delete(key); }
  focus() {} scrollIntoView() {}
  addEventListener(type, run) { const list = this.listeners.get(type) ?? []; list.push(run); this.listeners.set(type, list); }
  event(type, fields = {}) {
    const event = { key: "", prevented: false, stopped: false, preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, ...fields };
    for (const run of this.listeners.get(type) ?? []) { run(event); if (event.stopped) return event; }
    this["on" + type]?.(event); return event;
  }
}
test("chat search retains recent/title/draft matching and waits for modal close before keyboard handoff", t => {
  const dialog = new Node(), input = new Node(), results = new Node(), empty = new Node(), project = new Node();
  dialog.querySelector = () => project;
  const calls = [];
  globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), querySelector: () => dialog.open ? dialog : null });
  t.after(() => { delete globalThis.document; });
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  const entries = [
    { title: "Same title", draft: "First draft", project: null, body: { children: [] }, choose: row => calls.push(["first", row]) },
    { title: "Same title", draft: "Second draft", project: null, body: { children: [] }, choose: row => calls.push(["second", row]) },
  ];
  const { open } = chatSearch(dialog, input, results, empty, () => entries, input);
  open(); assert.equal(results.children.length, 2);
  input.value = "SECOND"; input.event("input"); assert.equal(results.children.length, 1);
  input.event("compositionstart"); input.event("keydown", { key: "Enter", isComposing: true });
  assert.equal(dialog.open, true); assert.equal(calls.length, 0);
  input.event("compositionend"); input.event("keydown", { key: "Enter", repeat: true }); assert.equal(dialog.open, true);
  input.event("keydown", { key: "Enter" }); assert.equal(dialog.open, false); assert.equal(calls.length, 0);
  dialog.onclose(); assert.deepEqual(calls, [["second", undefined]]);
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  document.event("keyup", { key: "Enter" });
  open(); input.value = "no match"; input.event("input"); assert.equal(empty.hidden, false);
  input.value = "   "; input.event("input"); assert.equal(results.children.length, 2);
  input.event("keydown", { key: "ArrowUp" }); input.event("keydown", { key: "Enter" }); dialog.onclose();
  assert.deepEqual(calls, [["second", undefined], ["second", undefined]]);
  open(); input.event("compositionstart"); dialog.close(); dialog.onclose(); assert.equal(calls.length, 2);
  open(); input.event("keydown", { key: "Enter" }); dialog.onclose();
  assert.deepEqual(calls.at(-1), ["first", undefined]);
});

test("project filters retain the query and exact IDs, label archived results, and reset on reopening", t => {
  const dialog = new Node(), input = new Node(), results = new Node(), empty = new Node(), project = new Node();
  const calls = [];
  dialog.querySelector = () => project;
  globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), querySelector: () => dialog.open ? dialog : null });
  t.after(() => { delete globalThis.document; });
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  const entries = [
    { title: "Review", draft: "Alpha draft", project: { id: "null", name: "Same project name" }, body: { children: [] }, choose: () => calls.push("alpha") },
    { title: "Review", draft: "Beta draft", project: { id: "beta", name: "Same project name" }, archived: true, body: { children: [] }, choose: () => calls.push("beta") },
    { title: "Review", draft: "Loose draft", project: null, body: { children: [] }, choose: () => calls.push("loose") },
    { title: "Unrelated", draft: "Other", project: { id: "beta", name: "Same project name" }, body: { children: [] }, choose: () => calls.push("other") },
  ];
  const { open } = chatSearch(dialog, input, results, empty, () => entries, input);
  open(); input.value = "review"; input.event("input");
  assert.equal(results.children.length, 3);
  assert.deepEqual(Array.from(project.children, node => node.value), ["", "null", '"null"', '"beta"']);
  project.value = '"beta"'; project.event("change");
  assert.equal(input.value, "review"); assert.equal(results.children.length, 1);
  assert.equal(results.children[0].children[0].textContent, "Archived · Restore and open · Same project name");
  input.event("compositionstart"); input.event("keydown", { key: "Enter", isComposing: true }); assert.equal(dialog.open, true);
  input.event("compositionend"); input.event("keydown", { key: "Enter", repeat: true }); assert.equal(dialog.open, true);
  project.value = "null"; project.event("change");
  assert.equal(results.children[0].children[0].textContent, "No project");
  input.event("keydown", { key: "Enter" }); assert.deepEqual(calls, []);
  dialog.onclose(); assert.deepEqual(calls, ["loose"]);
  open(); assert.equal(project.value, ""); assert.equal(input.value, ""); assert.equal(results.children.length, 4);
  project.value = '"null"'; project.event("change"); input.value = "missing"; input.event("input");
  assert.equal(empty.hidden, false); assert.equal(input.value, "missing");
  dialog.close(); dialog.onclose(); project.event("change"); assert.deepEqual(calls, ["loose"]);
  entries[0].project.name = "Renamed project"; open();
  assert.ok(project.children.some(node => node.textContent === "Renamed project"));
});

test("Return footer waits for close, ignores stale openings and consumes held or composing activation", t => {
  const dialog = new Node(), input = new Node(), results = new Node(), empty = new Node(), project = new Node();
  const editor = new Node(); editor.value = "Saved draft"; editor.setSelectionRange = () => {};
  dialog.querySelector = () => project;
  globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), activeElement: editor,
    querySelector: () => dialog.open ? dialog : null });
  t.after(() => { delete globalThis.document; });
  dialog.showModal = () => { dialog.open = true; }; dialog.close = () => { dialog.open = false; };
  const calls = [], identities = [{}, {}];
  let active = identities[0];
  const entries = () => identities.map((identity, index) => ({ identity, current: identity === active,
    title: "Chat " + index, draft: "Saved draft", project: null, body: { children: [] },
    choose(_row, selected) { active = identity; calls.push(index); selected?.(); },
  }));
  const navigation = chatSearch(dialog, input, results, empty, entries, editor);
  navigation.open();
  const footer = dialog.children[0], back = footer.children[0];
  assert.equal(footer.hidden, true);
  input.value = "Chat 1"; input.event("input"); input.event("keydown", { key: "Enter" }); dialog.onclose();
  assert.deepEqual(calls, [1]);
  navigation.open(); assert.equal(back.textContent, "Return to Chat 0"); assert.equal(footer.hidden, false);
  const stale = back.onclick;
  dialog.close(); dialog.onclose(); navigation.open(); stale(); assert.equal(dialog.open, true);
  assert.equal(back.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  input.event("compositionstart"); back.onclick(); assert.equal(dialog.open, true);
  input.event("compositionend"); back.event("keydown", { key: "Enter" }); back.onclick();
  assert.deepEqual(calls, [1]); dialog.onclose(); assert.deepEqual(calls, [1, 0]);
  assert.equal(document.event("keydown", { key: "Enter", repeat: true }).prevented, true);
  navigation.open(); assert.equal(footer.hidden, true);
});
