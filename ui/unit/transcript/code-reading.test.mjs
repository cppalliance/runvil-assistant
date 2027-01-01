import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { codeReading, recordCodePane, finishCodeReading, codeReadingLayout } = await loadSource("transcript/code-reading.ts");
const markdown = await loadSource("transcript/markdown.ts");

class Node {
  constructor(tag = "div") { this.tag = tag; }
  children = []; parentElement = null; hidden = false; inert = false; attributes = new Map(); listeners = new Map();
  className = ""; value = "";
  classList = {
    add: name => { this.className += " " + name; },
    remove: name => { this.className = this.className.split(" ").filter(value => value !== name).join(" "); },
    toggle: () => false,
  };
  height = 100; contentHeight = 600; top = 0; left = 0;
  get ownerDocument() { return document; }
  get isConnected() { return document.body.contains(this); }
  get firstElementChild() { return this.children[0] ?? null; }
  get textContent() { return this.value + this.children.map(child => child.textContent).join(""); }
  set textContent(value) { this.replaceChildren(); this.value = value; }
  get clientHeight() { return this.checkVisibility() ? this.height : 0; }
  get scrollHeight() { return this.checkVisibility() ? (this.tag === "pre" ? this.firstElementChild?.contentHeight ?? this.contentHeight : this.contentHeight) : 0; }
  get scrollTop() { return this.checkVisibility() ? this.top : 0; }
  set scrollTop(value) { this.top = Math.min(Math.max(0, value), Math.max(0, this.scrollHeight - this.clientHeight)); }
  get scrollLeft() { return this.checkVisibility() ? this.left : 0; }
  set scrollLeft(value) { this.left = this.checkVisibility() ? value : 0; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  checkVisibility() { return this.isConnected && !this.closest("[hidden], [inert]"); }
  closest() { return this.hidden || this.inert ? this : this.parentElement?.closest() ?? null; }
  append(...children) {
    for (let child of children) {
      if (typeof child === "string") { const text = new Node("text"); text.value = child; child = text; }
      if (child.tag === "fragment") { this.append(...[...child.children]); continue; }
      child.remove(); child.parentElement = this; this.children.push(child);
    }
  }
  remove() {
    if (this.contains(document.activeElement)) document.activeElement = document.body;
    if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this.value = ""; this.append(...children); }
  querySelectorAll(tag) { return this.children.flatMap(child => [...(child.tag === tag ? [child] : []), ...child.querySelectorAll(tag)]); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, run, options = {}) {
    const list = this.listeners.get(type) ?? []; list.push({ run, signal: options.signal }); this.listeners.set(type, list);
  }
  emit(type, event = {}) { for (const { run, signal } of this.listeners.get(type) ?? []) if (!signal?.aborted) run(event); }
  focus() { if (this.checkVisibility()) document.activeElement = this; }
}

function fixture(t) {
  const names = ["document", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia", "HTMLOListElement"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const frames = new Map(), observers = [];
  let next = 0, reduced = false, now = 0;
  const doc = { body: new Node("body"), createElement: tag => new Node(tag),
    createElementNS: (_, tag) => new Node(tag), createDocumentFragment: () => new Node("fragment") };
  doc.activeElement = doc.body;
  Object.assign(globalThis, {
    document: doc,
    HTMLOListElement: Node,
    ResizeObserver: class {
      targets = new Set();
      constructor(run) { this.run = run; observers.push(this); }
      observe(target) { this.targets.add(target); }
      unobserve(target) { this.targets.delete(target); }
      disconnect() { this.targets.clear(); }
    },
    requestAnimationFrame(run) { frames.set(++next, run); return next; },
    cancelAnimationFrame(id) { frames.delete(id); },
    matchMedia: () => ({ matches: reduced }),
  });
  const root = new Node("answer"); doc.body.append(root);
  let definitions = [], failure, currentSource = "";
  function draw() {
    if (failure) throw failure;
    root.replaceChildren(...definitions.map(({ offset = 0, value = "a", language = "ts", open = true, height = 600 }) => {
      const box = new Node("section"), pre = new Node("pre"), code = new Node("code");
      pre.contentHeight = height; code.contentHeight = height;
      pre.append(code); box.append(pre);
      recordCodePane(pre, { offset, value, language, open });
      return box;
    }));
    return true;
  }
  const view = codeReading(root, draw);
  const owned = [view];
  t.after(() => {
    for (const owner of owned) owner.reset();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  });
  return { root, view, frames, observers,
    own(owner) { owned.push(owner); },
    render(source, blocks) { definitions = blocks; currentSource = source; return view.render(source); },
    commit(blocks, source = currentSource + " terminal") { definitions = blocks; return finishCodeReading(root, source, draw); },
    fail(error) { failure = error; },
    pre(index = 0) { return root.querySelectorAll("pre")[index]; },
    button(index = 0) { return root.querySelectorAll("button")[index]; },
    scroll(top, left = 0, index = 0) { const pre = this.pre(index); pre.scrollTop = top; pre.scrollLeft = left; pre.emit("scroll"); },
    layout() { for (const observer of observers) observer.run([...observer.targets].map(target => ({ target }))); },
    reduced(value) { reduced = value; },
    frame() { const callbacks = [...frames.values()]; frames.clear(); now += 16; for (const run of callbacks) run(now); },
  };
}

test("new code follows, paused panes retain both axes, and Resume waits for new content", t => {
  const f = fixture(t);
  f.render("a", [{ value: "a" }, { offset: 20, value: "a", open: false }]);
  assert.equal(f.pre().scrollTop, 500);
  assert.equal(f.pre(1).scrollTop, 0, "a closed block does not start following");
  f.scroll(120, 45);
  assert.equal(f.button().hidden, true);
  f.render("ab", [{ value: "ab", height: 800 }, { offset: 20, value: "a", open: false }]);
  assert.equal(f.pre().scrollTop, 120); assert.equal(f.pre().scrollLeft, 45);
  assert.equal(f.button().hidden, false);
  f.button().focus(); f.button().emit("click");
  assert.equal(f.pre().scrollTop, 700);
  assert.equal(f.button().getAttribute("aria-disabled"), "true");
  assert.equal(f.view.preservesFocus(document.activeElement), true);
  f.render("abc", [{ value: "abc", height: 900 }, { offset: 20, value: "a", open: false }]);
  assert.equal(f.pre().scrollTop, 800); assert.equal(f.pre().scrollLeft, 45);
  assert.equal(document.activeElement, f.button());
  assert.equal(f.view.preservesFocus(f.pre()), false);
});

test("same labels never join origins, and replacement or replay starts a fresh generation", t => {
  const f = fixture(t);
  f.render("a", [{ value: "a" }, { offset: 30, value: "a" }]);
  f.scroll(60, 15); f.scroll(140, 35, 1);
  f.render("ab", [{ value: "ab" }, { offset: 30, value: "ab" }]);
  assert.deepEqual([f.pre().scrollTop, f.pre(1).scrollTop], [60, 140]);
  const stale = f.button();
  f.view.reset(); f.render("ab", [{ value: "ab" }]);
  stale.emit("click"); assert.equal(f.pre().scrollTop, 500);
  f.scroll(20); f.render("abc", [{ value: "unrelated" }]);
  assert.equal(f.pre().scrollTop, 500);
  assert.equal(f.button().hidden, true);
});

test("detached and hidden paints retain last measurable offsets without switching to following", t => {
  const f = fixture(t);
  f.render("a", [{ value: "a" }]); f.scroll(110, 80);
  f.root.remove(); f.layout();
  f.render("ab", [{ value: "ab", height: 900 }]);
  assert.equal(f.pre().clientHeight, 0);
  document.body.append(f.root); f.layout();
  assert.equal(f.pre().scrollTop, 110); assert.equal(f.pre().scrollLeft, 80);
  f.root.hidden = true; f.layout();
  f.render("abc", [{ value: "abc", height: 1000 }]);
  f.root.hidden = false; f.layout();
  assert.equal(f.pre().scrollTop, 110);
  assert.equal(f.button().hidden, false);
});

test("wheel interrupts Resume animation, reduced motion jumps, and reset removes all resources", t => {
  const f = fixture(t);
  f.render("a", [{ value: "a", height: 250 }]); f.scroll(40);
  f.render("ab", [{ value: "ab", height: 260 }]);
  f.button().focus(); f.button().emit("click"); assert.equal(f.frames.size, 1);
  f.frame(); const before = f.pre().scrollTop;
  f.pre().emit("wheel", { deltaY: -1 }); assert.equal(f.frames.size, 0);
  f.render("abc", [{ value: "abc", height: 270 }]); assert.equal(f.pre().scrollTop, before);
  f.reduced(true); f.button().emit("click");
  assert.equal(f.pre().scrollTop, 170); assert.equal(f.frames.size, 0);
  f.view.reset(); assert.equal(f.root.querySelectorAll("button").length, 0);
  assert.ok(f.observers.every(observer => observer.targets.size === 0));
  assert.equal(f.frames.size, 0);
});

test("authoritative source transfers only matching geometry and retires live controls", t => {
  const f = fixture(t);
  f.render("a", [{ value: "雪\r\na" }, { offset: 40, value: "a" }]);
  f.scroll(90, 25); f.scroll(70, 5, 1);
  f.render("ab", [{ value: "雪\r\nab" }, { offset: 40, value: "ab" }]);
  f.button().focus();
  assert.equal(f.commit([{ value: "雪\r\nabc", open: false }, { offset: 40, value: "different", open: false }]), true);
  assert.equal(f.pre().scrollTop, 90); assert.equal(f.pre().scrollLeft, 25);
  assert.equal(f.pre(1).scrollTop, 0);
  assert.equal(document.activeElement, f.pre());
  assert.equal(f.root.querySelectorAll("button").length, 0);
  assert.ok(f.observers.every(observer => observer.targets.size === 0));
});

test("hidden terminal positions survive reader teardown and restore once on the exact visible pane", t => {
  const f = fixture(t);
  const sync = codeReadingLayout(document.body), layout = f.observers[0];
  f.render("a", [{ value: "a" }]); f.scroll(150, 50);
  const original = f.pre();
  f.root.remove(); sync(); f.render("ab", [{ value: "ab" }]);
  assert.notEqual(f.pre(), original);
  assert.deepEqual([f.pre().scrollTop, f.pre().scrollLeft], [0, 0]);
  f.commit([{ value: "abc", open: false }]);
  const authoritative = f.pre();
  assert.equal(f.root.querySelectorAll("button").length, 0);
  assert.ok(f.observers.slice(1).every(observer => observer.targets.size === 0));
  layout.run([{ target: f.root }]);
  assert.equal(layout.targets.has(f.root), false, "a stale selected-body callback cannot reobserve a detached body");
  assert.deepEqual([authoritative.scrollTop, authoritative.scrollLeft], [0, 0]);
  document.body.append(f.root); sync();
  assert.deepEqual([f.pre().scrollTop, f.pre().scrollLeft], [150, 50]);
  f.pre().scrollTop = 20; sync(); f.layout();
  assert.equal(f.pre().scrollTop, 20, "consumed offsets never overwrite later user scrolling");
});

test("layout reveal restores a following terminal pane and ignores replaced pending nodes", t => {
  const f = fixture(t);
  const sync = codeReadingLayout(document.body);
  f.render("a", [{ value: "a" }]);
  f.root.hidden = true;
  f.render("ab", [{ value: "ab", height: 900 }]);
  f.commit([{ value: "abc", height: 1000, open: false }]);
  sync(); assert.equal(f.pre().scrollTop, 0);
  f.root.hidden = false; f.layout();
  assert.equal(f.pre().scrollTop, 900, "layout alone handles editor collapse without another application refresh");
  f.render("x", [{ value: "x" }]); f.scroll(180, 35);
  f.root.hidden = true; f.commit([{ value: "xy", open: false }]);
  const stale = f.pre();
  f.commit([{ value: "replacement", open: false }], "replacement source");
  f.root.hidden = false; sync(); f.layout();
  assert.notEqual(f.pre(), stale);
  assert.deepEqual([f.pre().scrollTop, f.pre().scrollLeft], [0, 0]);
});

test("replacing surrounding authoritative source cannot inherit a matching offset and code value", t => {
  const f = fixture(t);
  f.render("original heading and code", [{ offset: 40, value: "a" }]); f.scroll(90, 20);
  const original = f.pre();
  f.commit([{ offset: 40, value: "ab", open: false }], "different heading and code");
  assert.notEqual(f.pre(), original);
  assert.deepEqual([f.pre().scrollTop, f.pre().scrollLeft], [0, 0]);
});

test("unexpected paint and terminal failures retire observers, listeners and scheduled movement", t => {
  const f = fixture(t);
  f.render("a", [{ value: "a", height: 250 }]); f.scroll(40);
  f.render("ab", [{ value: "ab", height: 260 }]); f.button().emit("click");
  const error = Error("renderer failed"); f.fail(error);
  assert.throws(() => f.view.render("abc"), failure => failure === error);
  assert.equal(f.frames.size, 0); assert.ok(f.observers.every(observer => observer.targets.size === 0));
  f.fail(undefined); f.render("abcd", [{ value: "abcd" }]);
  f.fail(error); assert.throws(() => f.commit([]), failure => failure === error);
  assert.ok(f.observers.every(observer => observer.targets.size === 0));
});

test("real Markdown recognizes open fences, quoted/list boundaries and exact closing lengths", t => {
  const f = fixture(t), display = markdown.streamingMarkdown(f.root);
  f.own(display);
  const cases = [
    ["~~~ts\nline", true], ["~~~ts\nline\n", true], ["~~~ts\nline\n~~~", false],
    ["~~~ts\nline\n~~~\n", false], ["~~~ts\nline\n~~", true], ["~~~ts\nline\n```", true],
    ["````ts\nline\n```", true], ["````ts\nline\n`````", false],
    ["> ~~~ts\n> line", true], ["> ~~~ts\n> line\n> ~~~", false],
    ["- ~~~ts\n  line", true], ["- ~~~ts\n  line\n  ~~~", false],
    ["~~~ts\n> ~~~", true], ["雪🙂\r\n\r\n~~~ts\r\nline\r\n~~~", false],
  ];
  for (const [source, open] of cases) {
    display.reset();
    assert.equal(display.render(source), true, source);
    assert.equal(f.pre().scrollTop, open ? 500 : 0, source);
  }
});

test("real parser offsets retain a Unicode CRLF pane across close and a second growing fence", t => {
  const f = fixture(t), display = markdown.streamingMarkdown(f.root);
  f.own(display);
  let source = "雪🙂\r\n\r\n~~~ts\r\nline";
  display.render(source); f.scroll(125, 40);
  source += "\r\nmore"; display.render(source);
  assert.equal(f.button().hidden, false);
  assert.equal(f.pre().scrollTop, 125);
  source += "\r\n~~~\r\n\r\n```ts\r\nsecond"; display.render(source);
  assert.equal(f.pre().scrollTop, 125);
  assert.equal(f.button().hidden, true, "closing removes live Resume eligibility");
  assert.equal(f.pre(1).scrollTop, 500);
  source += "\r\nmore second"; display.render(source);
  assert.equal(f.pre().scrollTop, 125); assert.equal(f.pre().scrollLeft, 40);
  assert.equal(f.button().hidden, true);
  assert.equal(f.pre().firstElementChild.textContent, "line\r\nmore");
  markdown.renderMarkdown(f.root, source + "\r\n```", { codeViews: true, codeSaves: true });
  assert.equal(f.pre().scrollTop, 125);
  assert.equal(f.root.querySelectorAll("button").filter(button => button.className.includes("code-resume")).length, 0);
});
