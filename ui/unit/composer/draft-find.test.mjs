import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { draftFind } = await loadSource("composer/draft-find.ts");
class Node {
  isConnected = true; readOnly = false; disabled = false;
  value = ""; textContent = ""; children = []; attrs = new Map(); listeners = new Map(); open = false;
  selectionStart = 0; selectionEnd = 0; selectionDirection = "none"; scrollTop = 0; scrollLeft = 0;
  clientTop = 0; clientLeft = 0; clientHeight = 200; clientWidth = 300;
  closest() { return null; }
  checkVisibility() { return true; }
  removeEventListener(name) { this.listeners.delete(name); }
  dispatchEvent(event) { this.listeners.get(event.type)?.(event); }
  setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); this.setSelectionRange(start + text.length, start + text.length); }
  setAttribute(name, value) { this.attrs.set(name, value); }
  removeAttribute(name) { this.attrs.delete(name); }
  addEventListener(name, action) { this.listeners.set(name, action); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  focus() { document.activeElement = this; }
  select() { this.setSelectionRange(0, this.value.length); }
  setSelectionRange(start, end, direction = "none") { Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction }); }
  scrollIntoView() { this.revealed = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  cloneNode() { const node = new Node(); node.attrs = new Map(this.attrs); node.value = this.value; return node; }
  replaceWith(node) { document.replaceNode(this, node); for (const child of document.getElementById("draft-find").children) { if (child.children) child.children = child.children.map(value => value === this ? node : value); } }
  getBoundingClientRect() { return { top: 0, left: 0 }; }
  createValueRange(start, end) {
    this.measured = [start, end];
    return { getClientRects: () => [{ top: 800, left: 500, height: 22, width: 40 }],
      disconnect: () => { this.disconnected = true; } };
  }
}
function fixture(t, text = "first staging, then STAGING", geometry = Node.prototype.createValueRange) {
  const ids = new Map();
  const get = id => { if (!ids.has(id)) { const node = new Node(); node.id = id; ids.set(id, node); } return ids.get(id); };
  const listeners = new Map();
  for (const [name, value] of Object.entries({ InputEvent: class extends Event { constructor(type, options) { super(type, options); } }, HTMLElement: Node, HTMLButtonElement: Node, HTMLInputElement: Node,
    HTMLDialogElement: Node, document: { getElementById: get, querySelector: () => get("draft-find").open ? {} : null,
      createElement: () => new Node(), addEventListener: (name, action) => listeners.set(name, action),
      replaceNode: (old, node) => { node.id = old.id; ids.set(old.id, node); } } })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => { if (prior) Object.defineProperty(globalThis, name, prior); else delete globalThis[name]; });
  }
  const prompt = new Node(); prompt.value = text;
  prompt.createValueRange = geometry;
  const state = { owner: {}, available: true };
  const ui = draftFind(prompt, { current: () => state.owner, available: () => state.available });
  const panel = get("draft-find"), results = get("draft-find-results");
  const open = () => get("find-draft").onclick();
  const search = value => { get("draft-find-query").value = value; get("draft-find-query").oninput(); };
  const key = (key, fields = {}) => {
    const event = { key, target: get("draft-find-query"), preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; }, stopPropagation() { this.stopped = true; }, ...fields };
    listeners.get("keydown")(event);
    if (!event.stopped && panel.open) panel.listeners.get("keydown")(event);
    return event;
  };
  return { get, prompt, state, ui, get query() { return get("draft-find-query"); }, panel, results, open, search, key,
    release: key => listeners.get("keyup")({ key }) };
}

test("literal Unicode matching selects original UTF-16 offsets, including punctuation, emoji and newlines", t => {
  const text = "İ prefix 😀\nstaging.*[x] 😀\nSTAGING.*[x] 😀\naaaa";
  const f = fixture(t, text); f.open(); f.search("staging.*[x] 😀");
  assert.equal(f.results.children.length, 2);
  assert.equal(f.results.children[0].children[0].textContent, "Line 2 · Match 1");
  assert.equal(f.results.children[1].children[0].textContent, "Line 3 · Match 2");
  assert.equal(f.results.children[1].children[1].children[1].textContent, "STAGING.*[x] 😀");
  assert.equal(f.results.children[0].children[1].children[0], "", "context does not repeat preceding lines");
  assert.equal(f.results.children[0].children[1].children[2], "", "context does not repeat following lines");
  f.key("ArrowDown"); f.key("Enter");
  const start = text.indexOf("STAGING");
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd], [start, start + "STAGING.*[x] 😀".length]);
  assert.equal(f.prompt.value, text);
  assert.equal(document.activeElement, f.prompt);
  assert.deepEqual(f.prompt.measured, [start, start + "STAGING.*[x] 😀".length]);
  assert.equal(f.prompt.disconnected, true);
  assert.deepEqual([f.prompt.scrollTop, f.prompt.scrollLeft], [711, 370]);
  f.open(); f.search("😀\nSTAGING"); f.key("ArrowDown"); f.key("Enter");
  assert.equal(text.slice(f.prompt.selectionStart, f.prompt.selectionEnd), "😀\nSTAGING");
  f.open(); f.search("aa"); assert.equal(f.results.children.length, 2, "matches do not overlap");
});

test("all 145 identical passages are reachable in pages, with no arrow wrap", t => {
  const f = fixture(t, "staging ".repeat(145)); f.open(); f.search("staging");
  assert.equal(f.results.children.length, 100);
  assert.equal(f.get("draft-find-count").textContent, "Showing 1–100 of 145 matches");
  assert.equal(f.get("draft-find-previous").disabled, true);
  f.key("ArrowUp"); assert.equal(f.query.attrs.get("aria-activedescendant"), "draft-match-0");
  f.get("draft-find-next").onclick();
  assert.equal(f.query.value, "staging");
  assert.equal(f.query.attrs.get("aria-activedescendant"), "draft-match-100");
  assert.equal(f.get("draft-find-count").textContent, "Showing 101–145 of 145 matches");
  assert.equal(f.results.children.length, 45);
  assert.equal(f.get("draft-find-next").disabled, true);
  for (let i = 0; i < 50; i++) f.key("ArrowDown");
  assert.equal(f.query.attrs.get("aria-activedescendant"), "draft-match-144");
  f.get("draft-find-previous").onclick();
  assert.equal(f.query.attrs.get("aria-activedescendant"), "draft-match-0");
  f.get("draft-find-next").onclick();
  for (let i = 0; i < 31; i++) f.key("ArrowDown");
  f.key("Enter"); assert.equal(f.prompt.selectionStart, 131 * 8);
});

test("seed uses current single-line nonblank selection, not the last query, and caps query length", t => {
  const f = fixture(t, "staging\n  " + "x".repeat(513));
  f.prompt.setSelectionRange(0, 7); f.open(); assert.equal(f.query.value, "staging");
  f.search("other"); f.get("draft-find-cancel").onclick();
  f.open(); assert.equal(f.query.value, "staging"); f.get("draft-find-cancel").onclick();
  for (const [start, end] of [[0, 8], [8, 10], [10, 523], [0, 0]]) {
    f.prompt.setSelectionRange(start, end); f.open(); assert.equal(f.query.value, ""); f.get("draft-find-cancel").onclick();
  }
  f.open(); f.search("x".repeat(513)); assert.equal(f.query.value.length, 512);
});

test("cancel restores selection direction and scroll without a draft write or input event", t => {
  const f = fixture(t); const text = f.prompt.value;
  Object.defineProperty(f.prompt, "value", { get: () => text, set() { assert.fail("draft write"); } });
  f.prompt.dispatchEvent = () => assert.fail("input dispatched");
  f.prompt.setSelectionRange(2, 8, "backward"); f.prompt.scrollTop = 80; f.prompt.scrollLeft = 11;
  f.open(); f.search("staging"); f.key("ArrowDown");
  f.prompt.setSelectionRange(1, 1); f.prompt.scrollTop = 0; f.prompt.scrollLeft = 0;
  f.key("Escape");
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection, f.prompt.scrollTop, f.prompt.scrollLeft], [2, 8, "backward", 80, 11]);
  assert.ok(f.key("Escape", { repeat: true, target: f.prompt }).stopped);
  f.release("Escape"); assert.equal(f.key("Escape", { target: f.prompt }).stopped, undefined);
});

test("stale result and cancel recheck owner, text and availability without waiting for sync", t => {
  const f = fixture(t);
  for (const invalidate of [() => { f.state.owner = {}; }, () => { f.prompt.value += " replacement"; }, () => { f.state.available = false; }]) {
    for (const action of ["result", "cancel", "sync", "input"]) {
      f.state.available = true; f.open(); f.search("staging");
      const choose = f.results.children[0].onclick;
      invalidate(); f.prompt.setSelectionRange(3, 3); f.prompt.scrollTop = 19;
      if (action === "result") choose();
      else if (action === "cancel") f.get("draft-find-cancel").onclick();
      else if (action === "input") f.prompt.listeners.get("input")();
      else f.ui.sync();
      assert.equal(f.panel.open, false);
      assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.scrollTop], [3, 3, 19]);
    }
  }
});

test("empty/no-match Enter stays open; IME, modified and held Enter cannot activate or leak", t => {
  const f = fixture(t); f.open();
  assert.equal(f.get("draft-find-count").textContent, "Type text to find in your draft.");
  f.key("Enter"); assert.ok(f.panel.open);
  f.search("missing"); f.key("Enter"); assert.ok(f.panel.open);
  f.search("staging");
  for (const fields of [{ ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { repeat: true }]) {
    assert.ok(f.key("Enter", fields).stopped); assert.ok(f.panel.open);
  }
  f.panel.listeners.get("compositionstart")();
  f.key("Enter"); f.key("Escape"); assert.ok(f.panel.open);
  f.panel.listeners.get("compositionend")();
  f.key("Enter"); assert.equal(f.panel.open, false);
  assert.ok(f.key("Enter", { repeat: true, target: f.prompt }).stopped);
  f.release("Enter"); assert.equal(f.key("Enter", { target: f.prompt }).stopped, undefined);
});

test("a retained result from an older query or page cannot select a replacement occurrence", t => {
  const f = fixture(t, "staging next ".repeat(145)); f.open(); f.search("staging");
  const oldQuery = f.results.children[0].onclick;
  f.search("next"); oldQuery();
  assert.ok(f.panel.open); assert.equal(f.prompt.selectionStart, 0);
  const oldPage = f.results.children[0].onclick;
  f.get("draft-find-next").onclick(); oldPage();
  assert.ok(f.panel.open); assert.equal(f.prompt.selectionStart, 0);
  f.results.children[0].onclick(); assert.equal(f.prompt.selectionStart, 100 * 13 + 8);
});

test("missing native geometry still permits standard selection", t => {
  const f = fixture(t, "staging", null); f.ui.sync();
  assert.equal(f.get("find-draft").disabled, false);
  f.open(); f.search("staging"); f.key("Enter");
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd], [0, 7]);
});

test("geometry failure disconnects its range and leaves Cancel and retry safe", t => {
  let fail = true, disconnected = 0;
  const f = fixture(t, "first staging", function () {
    return { getClientRects() { if (fail) throw new Error("no layout"); return [{ top: 800, left: 0, height: 22, width: 40 }]; },
      disconnect() { disconnected++; } };
  });
  f.prompt.setSelectionRange(2, 4, "backward"); f.open(); f.search("staging"); f.key("Enter");
  assert.ok(f.panel.open); assert.equal(disconnected, 1);
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd], [2, 4]);
  assert.match(f.get("draft-find-count").textContent, /Try again/);
  f.get("draft-find-cancel").onclick();
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd, f.prompt.selectionDirection], [2, 4, "backward"]);
  f.open(); f.search("staging"); fail = false; f.key("Enter");
  assert.equal(f.panel.open, false); assert.equal(disconnected, 2);
  assert.deepEqual([f.prompt.selectionStart, f.prompt.selectionEnd], [6, 13]);
});

function replaceControls(f) {
  const [toggle, fields] = f.panel.children;
  toggle.onclick();
  return { input: fields.children[1], apply: fields.children[3] };
}
test("review replaces every page literally, deletion and no-op are explicit", t => {
  const f = fixture(t, "staging ".repeat(145)); f.open(); f.search("staging");
  const c = replaceControls(f); c.input.value = "$&"; c.input.oninput();
  assert.equal(c.apply.textContent, "Replace all 145 matches");
  c.apply.onclick(); assert.equal(f.prompt.value, "$& ".repeat(145)); assert.equal(f.panel.open, false);
  f.open(); f.search("$&"); const d = replaceControls(f);
  d.input.value = "$&"; d.input.oninput(); assert.equal(d.apply.disabled, true);
  d.input.value = ""; d.input.oninput(); assert.equal(d.apply.textContent, "Delete all 145 matches");
  d.apply.onclick(); assert.equal(f.prompt.value, " ".repeat(145));
});
test("oversized repeated replacement stays in review without editing", t => {
  const f = fixture(t, "x".repeat(40000)); f.open(); f.search("x");
  const c = replaceControls(f); c.input.value = "😀"; c.input.oninput();
  assert.equal(c.apply.disabled, true); assert.match(f.get("draft-find-count").textContent, /64 KB/);
  c.apply.onclick(); assert.equal(f.prompt.value, "x".repeat(40000)); assert.equal(f.panel.open, true);
});

test("post-close focus refusal reopens the same review and explicit retry applies once", t => {
  const f = fixture(t); f.open(); f.search("staging");
  const c = replaceControls(f); c.input.value = "preview"; c.input.oninput();
  f.prompt.focus = () => {};
  c.apply.onclick();
  assert.equal(f.panel.open, true); assert.equal(f.query.value, "staging");
  assert.equal(c.input.value, "preview"); assert.equal(f.prompt.value, "first staging, then STAGING");
  assert.match(f.get("draft-find-count").textContent, /focus/);
  f.prompt.focus = () => { document.activeElement = f.prompt; };
  c.apply.onclick(); assert.equal(f.prompt.value, "first preview, then preview");
  assert.equal(f.panel.open, false);
});

test("preview bounds every page without truncating the literal edit", t => {
  const f = fixture(t, "x ".repeat(120)); f.open(); f.search("x");
  const c = replaceControls(f); c.input.value = "a".repeat(65536); c.input.oninput();
  const previews = f.results.children.map(row => row.children[2].textContent);
  assert.equal(previews.length, 100);
  assert.ok(previews.every(text => text.length < 220 && text.includes("preview truncated")));
  assert.equal(c.input.value.length, 65536); assert.equal(c.apply.disabled, true);
  c.input.value = "b".repeat(300); c.input.oninput();
  assert.equal(c.apply.disabled, false); c.apply.onclick();
  assert.equal(f.prompt.value, ("b".repeat(300) + " ").repeat(120));
});
