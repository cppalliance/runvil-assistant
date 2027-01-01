import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
import { toastSpy } from "../shell/toast-spy.mjs";

const { projectTreeSelection } = await loadSource("files/project-tree-selection.ts", { "./toasts": "./shell/toast-spy.mjs" });
const path = name => "/project/" + name;
const paths = ["a", "b", "c", "d", "e"].map(path);

class Events {
  listeners = new Map();
  addEventListener(name, run, options = {}) {
    const entries = this.listeners.get(name) ?? new Set(); entries.add(run); this.listeners.set(name, entries);
    options.signal?.addEventListener("abort", () => entries.delete(run), { once: true });
  }
  emit(name, fields = {}) {
    const event = { preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...fields };
    for (const run of this.listeners.get(name) ?? []) { run(event); if (event.stopped) break; }
    return event;
  }
}
class Element extends Events {
  children = []; hidden = false; textContent = ""; inert = false; isConnected = true;
  classList = { toggle() {} };
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  checkVisibility() { return !this.hidden && (!this.parent || this.parent.checkVisibility()); }
  closest() { return this.inert ? this : this.parent?.closest() ?? null; }
  focus() { document.activeElement = this; }
  remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
}
function fixture(t) {
  const saved = new Map(["document", "window", "navigator", "toastFixture"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  globalThis.document = Object.assign(new Events(), { activeElement: null, createElement: () => new Element() });
  globalThis.window = new Events(); globalThis.toastFixture = toastSpy();
  const copied = [], added = [], clipboard = { writeText: async text => { copied.push(text); } };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard } });
  const host = new Element(), row = new Element(), controller = new AbortController();
  let result = { kind: "added" }, adding = () => {}, changed = 0;
  const selection = projectTreeSelection(host, {
    addToChat(values, current) { added.push([...values]); adding(current); return result; },
    changed() { changed++; }, control: () => row,
  }, controller.signal);
  const bar = host.children[0], [start, controls, problem] = bar.children;
  const [summary, buttons] = controls.children, [add, copy, clear, cancel] = buttons.children;
  selection.view(paths);
  t.after(() => {
    controller.abort(); window.emit("blur");
    for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
  });
  return { selection, host, row, controller, bar, start, summary, problem, add, copy, clear, cancel, added, copied, clipboard,
    notice: globalThis.toastFixture.notice, changed: () => changed,
    result: value => { result = value; }, adding: action => { adding = action; },
    begin() { start.onclick(); assert.equal(document.activeElement, row); },
    checked: () => paths.filter(selection.has),
  };
}

test("mode checks files without preview and first-selection order includes hidden checks", t => {
  const f = fixture(t); f.begin(); f.selection.choose(paths[2]); f.selection.choose(paths[0]);
  assert.deepEqual(f.selection.offer(paths[0]).paths, [paths[2], paths[0]]);
  f.selection.view([paths[1], paths[3]]); assert.match(f.summary.textContent, /2 outside this view/u);
  f.selection.all(); const offer = f.selection.offer(paths[1]);
  assert.deepEqual(offer.paths, [paths[2], paths[0], paths[1], paths[3]]);
  assert.throws(() => offer.paths.push(paths[4]), TypeError);
  assert.deepEqual(f.added, []);
});

test("ranges shrink only their generated members and a reset anchor starts with one additional file", t => {
  const f = fixture(t); f.begin(); f.selection.choose(paths[4]); f.selection.choose(paths[1]);
  f.selection.choose(paths[3], true); assert.deepEqual(f.checked(), paths.slice(1));
  f.selection.choose(paths[2], true); assert.deepEqual(f.checked(), [paths[1], paths[2], paths[4]]);
  f.selection.view([paths[0], paths[3]], true); f.selection.choose(paths[3], true);
  assert.deepEqual(f.checked(), [paths[1], paths[2], paths[3], paths[4]]);
  assert.deepEqual(f.selection.offer(paths[3]).paths, [paths[4], paths[1], paths[2], paths[3]]);
});

test("right-click checked preserves the batch, unchecked replaces it, and old offers never revive", t => {
  const f = fixture(t); f.begin(); f.selection.choose(paths[0]); f.selection.choose(paths[2]);
  const old = f.selection.offer(paths[0]); assert.deepEqual(old.paths, [paths[0], paths[2]]);
  f.selection.choose(paths[2]); f.selection.choose(paths[2]); assert.equal(old.current(), false); old.add();
  assert.deepEqual(f.added, []); assert.deepEqual(f.selection.offer(paths[3]).paths, [paths[3]]);
  assert.deepEqual(f.checked(), [paths[3]]); assert.equal(f.selection.offer("relative"), undefined);
});

test("refused Add preserves checks for retry; accepted narrow handoff ends mode without stealing prompt focus", t => {
  const f = fixture(t); f.begin(); f.selection.choose(paths[1]);
  f.result({ kind: "blocked", message: "Shorten the draft." }); f.add.onclick();
  assert.equal(f.selection.active, true); assert.deepEqual(f.checked(), [paths[1]]);
  assert.equal(f.problem.hidden, false); assert.equal(f.problem.textContent, "Shorten the draft.");
  const prompt = new Element(); f.result({ kind: "added" }); f.adding(() => { f.host.hidden = true; prompt.focus(); });
  f.add.onclick(); assert.equal(f.selection.active, false); assert.deepEqual(f.checked(), []);
  assert.equal(document.activeElement, prompt); assert.deepEqual(f.added, [[paths[1]], [paths[1]]]);
});

test("Copy success keeps mode/checks, denial permits retry, and changed-session feedback is retired", async t => {
  const f = fixture(t); f.begin(); f.selection.choose(paths[2]); f.selection.choose(paths[0]);
  f.copy.onclick(); await setImmediate();
  assert.deepEqual(f.copied, [paths[2] + "\n" + paths[0]]);
  assert.equal(f.notice.textContent, "Copied selected paths"); assert.equal(f.selection.active, true);
  f.clipboard.writeText = async () => { throw new Error("denied"); };
  f.copy.onclick(); await setImmediate(); assert.equal(f.notice.textContent, "Copy failed. Try again.");
  assert.deepEqual(f.checked(), [paths[0], paths[2]]);
  let finish; f.clipboard.writeText = () => new Promise(resolve => { finish = resolve; });
  f.copy.onclick(); f.selection.view([paths[1]], true); finish(); await setImmediate();
  assert.equal(f.notice.hidden, true); assert.equal(f.selection.active, true);
});

test("hidden/inert/disposed contexts cannot activate captures, and view changes retire them", t => {
  const f = fixture(t); f.begin(); f.selection.choose(paths[0]); const offer = f.selection.offer(paths[0]);
  f.host.hidden = true; offer.add(); f.host.hidden = false; f.host.inert = true; offer.add();
  f.host.inert = false; f.selection.view(paths, true); offer.add(); assert.deepEqual(f.added, []);
  const current = f.selection.offer(paths[0]); f.controller.abort(); current.add(); assert.deepEqual(f.added, []);
});

test("Clear retains mode, Cancel ends it, and repeated/composing toolbar keys are suppressed", t => {
  const f = fixture(t); f.begin(); f.selection.all(); f.clear.onclick();
  assert.equal(f.selection.active, true); assert.deepEqual(f.checked(), []); assert.equal(f.add.disabled, true);
  for (const fields of [{ repeat: true }, { isComposing: true }]) {
    assert.equal(f.bar.emit("keydown", { key: "Enter", ...fields }).prevented, true);
  }
  f.cancel.focus(); f.cancel.onclick(); assert.equal(f.selection.active, false); assert.equal(document.activeElement, f.start);
});

test("a held action Enter cannot become Send after insertion disposes the tree", t => {
  const f = fixture(t); f.begin(); f.selection.choose(paths[0]);
  document.emit("keydown", { key: "Enter", repeat: false }); f.adding(() => f.controller.abort()); f.add.onclick();
  const held = document.emit("keydown", { key: "Enter", repeat: true });
  assert.equal(held.prevented, true); assert.equal(held.stopped, true);
  document.emit("keyup", { key: "Enter" });
  assert.equal(document.emit("keydown", { key: "Enter", repeat: false }).prevented, undefined);
});

test("the edit-time snapshot guard survives narrow hiding but refuses reentrant selection changes", t => {
  const f = fixture(t); f.begin(); f.selection.choose(paths[0]);
  f.adding(current => {
    assert.equal(current(), true); f.host.hidden = true; assert.equal(current(), true);
    f.host.hidden = false; f.selection.choose(paths[1]); assert.equal(current(), false);
  });
  f.add.onclick(); assert.equal(f.selection.active, true); assert.deepEqual(f.checked(), [paths[0], paths[1]]);
});
