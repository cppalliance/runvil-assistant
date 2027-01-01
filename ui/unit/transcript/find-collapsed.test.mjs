import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
// Both owners must share the same gesture registry, as they do in the app bundle.
const { outputFiles } = await build({
  stdin: { contents: 'export { findInView } from "./transcript/find"; export { activityDisclosure } from "./turns/activity-disclosure";',
    resolveDir: fileURLToPath(new URL("../../src/", import.meta.url)) },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { findInView, activityDisclosure } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

class Element {
  constructor(tag = "div") { this.tag = tag; }
  children = []; listeners = new Map(); style = {}; hidden = false; value = ""; scrollTop = 0; scrollLeft = 0;
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  prepend(node) { node.parentElement = this; this.children.unshift(node); }
  get isConnected() { return true; }
  querySelectorAll(tag) { return this.children.flatMap(child => [...(tag.split(", ").includes(child.tag) ? [child] : []), ...(child.querySelectorAll?.(tag) ?? [])]); }
  dispatchEvent(event) {
    if (!event.target) Object.defineProperty(event, "target", { value: this });
    this.listeners.get(event.type)?.(event);
    if (event.bubbles) this.parentElement?.dispatchEvent(event);
  }
  contains(node) { return this === node || this.children.some(child => child === node || child.contains?.(node)); }
  addEventListener(type, run) { this.listeners.set(type, run); }
  focus() { document.activeElement = this; } select() {} before() {} setAttribute() {}
  getBoundingClientRect() { return { left: 0, right: 500, top: 0, bottom: 500, width: 500, height: 500 }; }
  closest(selector) {
    const choices = selector.split(", ");
    for (let node = this; node; node = node.parentElement) {
      if (choices.includes(node.tag) || choices.includes("[hidden]") && node.hidden
        || choices.includes("[aria-hidden=true]") && node.ariaHidden) return node;
    }
    return null;
  }
  checkVisibility() {
    for (let node = this; node; node = node.parentElement) {
      if (node.hidden || node.style.display === "none" || node.style.visibility === "hidden" || node.style.opacity === "0"
        || node !== this && node.style.contentVisibility === "hidden" || node instanceof Details && !node.open) return false;
    }
    return true;
  }
}
class Details extends Element { constructor() { super("details"); } open = false; }
class Text { constructor(data) { this.data = data; } get length() { return this.data.length; } }
class Range {
  setStart(node, offset) { this.startContainer = node; this.start = offset; }
  setEnd(node, offset) { this.endContainer = node; this.end = offset; }
  getBoundingClientRect() { return { left: 20, right: 120, top: 20, bottom: 40, width: 100, height: 20 }; }
}

function fixture(t) {
  const names = ["Element", "HTMLDetailsElement", "Text", "Range", "Highlight", "CSS", "document", "window", "NodeFilter",
    "getComputedStyle", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame"];
  const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const callbacks = [];
  let observer;
  Object.assign(globalThis, { Element, HTMLDetailsElement: Details, Text, Range, Highlight: class extends Array {},
    CSS: { highlights: new Map() }, NodeFilter: { SHOW_TEXT: 4 },
    getComputedStyle: node => ({ display: "block", visibility: "visible", opacity: "1", contentVisibility: "visible", ...node.style }),
    MutationObserver: class { constructor(run) { observer = run; } observe() {} disconnect() {} takeRecords() { return []; } },
    requestAnimationFrame: run => { callbacks.push(run); return callbacks.length; }, cancelAnimationFrame() {},
    window: new EventTarget(),
    document: Object.assign(new EventTarget(), { createElement: tag => new Element(tag), getSelection: () => null, createTreeWalker(root) {
      const nodes = [];
      function visit(node) { if (node instanceof Text) nodes.push(node); else node.children.forEach(visit); }
      visit(root); let index = 0; return { nextNode: () => nodes[index++] ?? null };
    } }),
  });
  t.after(() => { for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  const bar = new Element(), root = new Element(), editor = new Element(); bar.hidden = true;
  const controls = Object.fromEntries(["input", "output", ".previous", ".next", ".close", ".return-position", ".match-case", ".whole-word", ".regex"]
    .map(name => [name, new Element()]));
  bar.querySelector = selector => controls[selector]; bar.nextElementSibling = new Element();
  bar.append(...Object.values(controls));
  const find = findInView(bar, root, editor);
  function entry(value, parent = root) {
    const group = new Details(), summary = new Element("summary"), pre = new Element("pre"), text = new Text(value);
    pre.append(text); group.append(summary, pre); parent.append(group);
    return { group, summary, pre, text };
  }
  return { root, editor, bar, find, controls, entry,
    query(value) { controls.input.value = value; controls.input.oninput(); },
    refresh() { observer(); while (callbacks.length) callbacks.shift()(); },
    manual(summary) { root.listeners.get("click")({ target: summary }); summary.parentElement.open = !summary.parentElement.open; },
  };
}

function regexWorkers(t) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  const workers = [];
  globalThis.Worker = class {
    constructor() { workers.push(this); }
    postMessage(message) { this.message = message; }
    terminate() { this.terminated = true; }
    reply(outcome) { this.onmessage({ data: { type: "result", id: this.message.id, outcome } }); }
  };
  t.after(() => { if (saved) Object.defineProperty(globalThis, "Worker", saved); else delete globalThis.Worker; });
  return workers;
}
const flushRegex = async () => { await Promise.resolve(); await Promise.resolve(); };

test("dismissal Enter belongs to Find until release or blur, including after reopening", t => {
  const f = fixture(t); f.entry("needle");
  const key = (type, fields = {}) => Object.assign(new Event(type, { cancelable: true }), { key: "Enter", ...fields });
  for (const control of [".close", ".return-position"]) {
    f.find.open(); f.query("needle");
    const first = key("keydown"); Object.defineProperty(first, "target", { value: f.controls[control] });
    f.bar.onkeydown(first);
    assert.equal(first.defaultPrevented, false, "The first Enter retains native button activation");
    f.controls[control].onclick(); assert.equal(f.find.isOpen(), false); assert.equal(document.activeElement, f.editor);
    const repeated = key("keydown", { repeat: true }); document.dispatchEvent(repeated);
    assert.equal(repeated.defaultPrevented, true);
    f.find.open();
    const reopened = key("keydown", { repeat: true }); document.dispatchEvent(reopened);
    assert.equal(reopened.defaultPrevented, true, "Reopening does not release the physical dismissal key");
    const other = key("keydown", { key: "x" }); document.dispatchEvent(other); assert.equal(other.defaultPrevented, false);
    document.dispatchEvent(key("keyup", { key: "x" }));
    const stillHeld = key("keydown", { repeat: true }); document.dispatchEvent(stillHeld); assert.equal(stillHeld.defaultPrevented, true);
    if (control === ".close") document.dispatchEvent(key("keyup"));
    else window.dispatchEvent(new Event("blur"));
    const fresh = key("keydown"); document.dispatchEvent(fresh); assert.equal(fresh.defaultPrevented, false);
  }
  for (const fields of [{ isComposing: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
    const first = key("keydown", fields); Object.defineProperty(first, "target", { value: f.controls[".close"] });
    f.bar.onkeydown(first); assert.equal(first.defaultPrevented, false);
    const follow = key("keydown", { repeat: true }); document.dispatchEvent(follow); assert.equal(follow.defaultPrevented, false);
  }
  f.controls.input.listeners.get("compositionstart")();
  const composing = key("keydown"); Object.defineProperty(composing, "target", { value: f.controls[".close"] });
  f.bar.onkeydown(composing);
  const follow = key("keydown", { repeat: true }); document.dispatchEvent(follow); assert.equal(follow.defaultPrevented, false);
});

test("pending regex follows streaming replacements and retires on Close, target switch, release, and chat reset", async t => {
  const workers = regexWorkers(t), f = fixture(t), entry = f.entry("alpha");
  f.find.open(); f.query("alpha"); f.controls[".regex"].onclick(); await flushRegex();
  const old = workers.at(-1);
  entry.text.data = "alpha streamed"; f.refresh(); await flushRegex();
  assert.ok(old.terminated);
  const streamed = workers.at(-1);
  assert.deepEqual(streamed.message.request.blocks, ["alpha streamed"]);
  f.root.children.length = 0;
  f.entry("alpha replacement"); f.refresh(); await flushRegex();
  assert.ok(streamed.terminated);
  assert.deepEqual(workers.at(-1).message.request.blocks, ["alpha replacement"]);
  const chat = workers.at(-1), file = new Element();
  f.entry("alpha file", file).group.open = true;
  f.find.open(file);
  assert.ok(chat.terminated);
  assert.equal(f.controls[".regex"].ariaPressed, "false");
  f.query("alpha"); f.controls[".regex"].onclick(); await flushRegex();
  const fileWorker = workers.at(-1);
  f.find.close();
  assert.ok(fileWorker.terminated);
  fileWorker.reply({ kind: "matches", matches: [{ block: 0, start: 0, end: 5 }], capped: false, skippedZeroWidth: false });
  await flushRegex();
  assert.equal(f.find.isOpen(), false);
  assert.equal(CSS.highlights.has("chat-match"), false);
  f.find.open(file); await flushRegex();
  const reopening = workers.at(-1);
  f.find.releaseFile();
  assert.ok(reopening.terminated);
  f.find.open(); await flushRegex();
  assert.equal(f.controls.input.value, "alpha");
  assert.equal(f.controls[".regex"].ariaPressed, "true");
  const returned = workers.at(-1);
  f.find.reset();
  assert.ok(returned.terminated);
  returned.reply({ kind: "matches", matches: [{ block: 0, start: 0, end: 5 }], capped: false, skippedZeroWidth: false });
  await flushRegex();
  assert.equal(f.controls.input.value, "");
  assert.equal(f.find.hasMatch(), false);
});

test("regex maps inline UTF-16 ranges and composition start immediately retires navigation", async t => {
  const workers = regexWorkers(t), f = fixture(t), entry = f.entry("😀a");
  const tail = new Text("bc"); entry.pre.append(tail);
  f.find.open(); f.query("abc"); f.controls[".regex"].onclick(); await flushRegex();
  assert.deepEqual(workers[0].message.request.blocks, ["😀abc"]);
  workers[0].reply({ kind: "matches", matches: [{ block: 0, start: 2, end: 5 }], capped: false, skippedZeroWidth: false });
  await flushRegex();
  const range = CSS.highlights.get("chat-match")[0];
  assert.equal(range.startContainer, entry.text); assert.equal(range.start, 2);
  assert.equal(range.endContainer, tail); assert.equal(range.end, 2);
  assert.equal(f.find.hasMatch(), true);
  f.controls.input.listeners.get("compositionstart")();
  assert.equal(f.find.hasMatch(), false);
  assert.equal(f.find.move(false), false);
  assert.equal(f.controls[".next"].disabled, true);
  assert.equal(CSS.highlights.has("chat-match"), false);
  f.query("bc"); await flushRegex();
  assert.equal(workers.length, 1);
  f.controls.input.listeners.get("compositionend")(); await flushRegex();
  assert.equal(workers.length, 2);
  f.find.close();
});

test("regex retires old source ranges, cancelled scans, and late replies without changing Return", async t => {
  const workers = regexWorkers(t), f = fixture(t), entry = f.entry("alpha beta");
  f.root.scrollTop = 75;
  f.find.open(); f.query("alpha"); f.controls[".regex"].onclick();
  await flushRegex();
  const first = workers.at(-1);
  f.query("beta"); await flushRegex();
  assert.ok(first.terminated);
  first.reply({ kind: "matches", matches: [{ block: 1, start: 0, end: 5 }], capped: false, skippedZeroWidth: false });
  assert.equal(f.controls.output.value, "Searching…");
  const latest = workers.at(-1);
  entry.text.data = "gone";
  latest.reply({ kind: "matches", matches: [{ block: 0, start: 6, end: 10 }], capped: false, skippedZeroWidth: false });
  await flushRegex();
  assert.equal(f.find.hasMatch(), false);
  f.controls[".return-position"].onclick();
  assert.equal(f.root.scrollTop, 75);
  assert.ok(workers.at(-1).terminated);
  assert.equal(f.bar.hidden, true);
});

test("regex failure pauses automatic retries but reopening preserves mode and retries", async t => {
  const workers = regexWorkers(t), f = fixture(t);
  f.entry("alpha"); f.find.open(); f.query("["); f.controls[".regex"].onclick();
  await flushRegex();
  workers.at(-1).reply({ kind: "invalid" }); await flushRegex();
  assert.equal(f.controls.input.ariaInvalid, "true");
  assert.match(f.controls.output.value, /Invalid regular expression/);
  f.refresh(); await flushRegex();
  assert.equal(workers.length, 1);
  f.find.close(); f.find.open(); await flushRegex();
  assert.equal(f.controls[".regex"].ariaPressed, "true");
  assert.equal(workers.length, 2);
  f.find.reset();
  assert.ok(workers.at(-1).terminated);
  assert.equal(f.controls[".regex"].ariaPressed, "false");
});

test("Find restores its temporary expansions when changing matches, clearing and closing", t => {
  const f = fixture(t), a = f.entry("needle alpha"), b = f.entry("needle beta");
  f.find.open(); f.query("needle");
  assert.equal(f.controls.output.value, "1 / 2 results");
  assert.deepEqual([a.group.open, b.group.open], [true, false]);
  f.controls[".next"].onclick();
  assert.deepEqual([a.group.open, b.group.open], [false, true]);
  f.query(""); assert.deepEqual([a.group.open, b.group.open], [false, false]);
  f.query("alpha"); f.find.close(); assert.equal(a.group.open, false); assert.equal(document.activeElement, f.editor);
});

test("manual summary activation owns its ancestors and passive refresh does not reopen it", t => {
  const f = fixture(t), outer = new Details(); f.root.append(outer);
  const a = f.entry("needle alpha", outer), b = f.entry("needle beta", outer);
  f.find.open(); f.query("beta");
  f.manual(a.summary); f.refresh(); f.find.close();
  assert.deepEqual([outer.open, a.group.open, b.group.open], [true, true, false]);
  f.find.open(); f.query("beta"); f.manual(b.summary); f.refresh();
  assert.equal(b.group.open, false, "a user can close the currently matched disclosure");
  f.find.close(); assert.equal(outer.open, true);
});

test("hidden descendants cannot become matches merely because a disclosure is folded", t => {
  const f = fixture(t); f.entry("needle public");
  for (const style of [{ display: "none" }, { visibility: "hidden" }, { opacity: "0" }, { contentVisibility: "hidden" }]) {
    const entry = f.entry("needle hidden"); entry.pre.style = style;
  }
  f.entry("needle hidden attribute").pre.hidden = true;
  f.entry("needle hidden aria").pre.ariaHidden = true;
  f.find.open(); f.query("needle"); assert.equal(f.controls.output.value, "1 / 1 results");
});

test("live removal releases temporary disclosures and file search retains visible-only behavior", t => {
  const f = fixture(t), entry = f.entry("needle");
  f.find.open(); f.query("needle"); entry.text.data = "Changed output"; f.refresh();
  assert.equal(f.controls.output.value, "0 results"); assert.equal(entry.group.open, false);
  // A separate file root has the same native folded markup but is not a chat.
  const file = new Element(); const details = f.entry("needle", file);
  f.find.open(file); f.query("needle"); assert.equal(f.controls.output.value, "0 results");
  assert.equal(details.group.open, false);
});

test("a scoped explicit activity gesture supersedes Find expansion without affecting another turn", t => {
  const f = fixture(t), turn = new Element(), other = new Element(); f.root.append(turn, other);
  const a = f.entry("needle alpha", turn), b = f.entry("needle beta", turn), c = f.entry("needle gamma", other);
  activityDisclosure(turn).complete();
  const button = turn.querySelectorAll("button")[0];
  f.find.open(); f.query("alpha");
  button.onclick(); f.refresh(); f.find.close();
  assert.deepEqual([a.group.open, b.group.open, c.group.open], [true, true, false]);
  f.find.open(); f.query("alpha"); button.onclick(); f.refresh();
  assert.deepEqual([a.group.open, b.group.open], [false, false]);
  f.find.close(); assert.deepEqual([a.group.open, b.group.open], [false, false]);
  f.find.open(); f.query("gamma");
  button.onclick(); f.find.close();
  assert.deepEqual([a.group.open, b.group.open, c.group.open], [true, true, false]);
});

test("Return restores the first Find position and nested offsets after disclosure cleanup, preserving explicit choices", t => {
  const f = fixture(t), a = f.entry("needle alpha"), b = f.entry("needle beta");
  f.root.scrollTop = 140; a.pre.scrollLeft = 32; a.pre.scrollTop = 18;
  f.editor.value = "Keep this draft"; f.editor.selectionStart = 5; f.editor.selectionEnd = 9;
  f.find.open(); f.query("alpha");
  f.root.scrollTop = 800; a.pre.scrollLeft = 400; a.pre.scrollTop = 90;
  f.find.open(); f.query("beta"); f.manual(a.summary); f.refresh();
  f.controls[".return-position"].onclick();
  assert.deepEqual([f.root.scrollTop, a.pre.scrollLeft, a.pre.scrollTop], [140, 32, 18]);
  assert.deepEqual([a.group.open, b.group.open], [true, false]);
  assert.deepEqual([f.editor.value, f.editor.selectionStart, f.editor.selectionEnd], ["Keep this draft", 5, 9]);
  assert.equal(document.activeElement, f.editor); assert.equal(f.find.isOpen(), false);
  assert.equal(CSS.highlights.size, 0);
  f.root.scrollTop = 200; f.controls[".return-position"].onclick(); assert.equal(f.root.scrollTop, 200);
});

test("Close keeps the current position; reopen, file release, target change and reset cannot reuse an old origin", t => {
  const f = fixture(t), file = new Element(); f.entry("needle");
  const back = () => f.controls[".return-position"].onclick();
  f.root.scrollTop = 100; f.find.open(); f.root.scrollTop = 400; f.find.close();
  assert.equal(f.root.scrollTop, 400);
  f.find.open(); f.root.scrollTop = 800; back(); assert.equal(f.root.scrollTop, 400);
  f.find.open(); f.root.scrollTop = 700;
  file.scrollTop = 40; f.find.open(file); file.scrollTop = 300; back();
  assert.deepEqual([f.root.scrollTop, file.scrollTop], [700, 40]);
  assert.equal(document.activeElement, file);
  f.find.open(file); file.scrollTop = 500; f.find.releaseFile(); back();
  assert.equal(file.scrollTop, 500);
  // The viewer reuses this element for another file or preview mode.
  file.scrollTop = 60; f.find.open(file); file.scrollTop = 600; back(); assert.equal(file.scrollTop, 60);
  f.find.open(); f.root.scrollTop = 900; f.find.reset(); back(); assert.equal(f.root.scrollTop, 900);
});

test("Return skips removed nested scroll containers and does not resurrect removed content", t => {
  const f = fixture(t), a = f.entry("needle");
  f.root.scrollTop = 100; a.pre.scrollLeft = 20; f.find.open(); f.query("needle");
  a.pre.scrollLeft = 200; f.root.children = []; f.refresh(); f.root.scrollTop = 350;
  f.controls[".return-position"].onclick();
  assert.equal(a.pre.scrollLeft, 200); assert.equal(f.root.scrollTop, 100);
  assert.deepEqual(f.root.children, []); assert.equal(a.group.open, false);
});


test("move wraps the exact open target, preserves focus/query/origin and is inert when closed or empty", t => {
  const f = fixture(t), a = f.entry("needle alpha"), b = f.entry("needle beta");
  assert.equal(f.find.move(false), false);
  f.root.scrollTop = 140; f.find.open(); f.query("needle");
  f.editor.value = "Keep draft"; f.editor.selectionStart = 2; f.editor.selectionEnd = 5; f.editor.focus();
  assert.equal(f.find.move(true), true); assert.equal(f.controls.output.value, "2 / 2 results");
  assert.deepEqual([a.group.open, b.group.open], [false, true]);
  assert.equal(f.find.move(false), true); assert.equal(f.controls.output.value, "1 / 2 results");
  assert.equal(document.activeElement, f.editor); assert.equal(f.controls.input.value, "needle");
  assert.deepEqual([f.editor.value, f.editor.selectionStart, f.editor.selectionEnd], ["Keep draft", 2, 5]);
  f.root.scrollTop = 700; f.controls[".return-position"].onclick();
  assert.equal(f.root.scrollTop, 140); assert.equal(f.find.move(true), false);
  f.find.open(); f.query("absent"); assert.equal(f.find.move(false), false);
  const file = new Element(); const item = f.entry("needle file one needle file two", file); item.group.open = true;
  f.find.open(file); f.query("needle"); file.focus();
  assert.equal(f.find.move(false), true); assert.equal(f.controls.output.value, "2 / 2 results");
  assert.equal(document.activeElement, file); assert.equal(CSS.highlights.get("chat-current")[0].startContainer, item.text);
  f.find.releaseFile(); assert.equal(f.find.move(false), false);
});
