import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { streamingAnswer } = await loadSource("turns/streaming-answer.ts");
const element = { ownerDocument: { activeElement: null, getSelection: () => null }, contains: () => false };
const view = (element, render) => ({ element, render, preservesFocus: () => false, reset() {} });
let frames;
beforeEach(t => {
  const names = ["requestAnimationFrame", "cancelAnimationFrame"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  let next = 0;
  frames = new Map();
  globalThis.requestAnimationFrame = callback => { frames.set(++next, callback); return next; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
});
function paint() {
  const callbacks = [...frames.values()];
  frames.clear();
  for (const callback of callbacks) callback();
}

test("deltas share a frame, include incomplete fences, and preserve exact source across paints", () => {
  const rendered = [], stream = streamingAnswer(view(element, source => rendered.push(source)));
  stream.append("# Growing\n\n```ts\n");
  stream.append("const snow = '雪';  ");
  assert.equal(frames.size, 1);
  assert.deepEqual(rendered, []);
  paint();
  assert.deepEqual(rendered, ["# Growing\n\n```ts\nconst snow = '雪';  "]);
  stream.append("\n```\n\n- Next item");
  paint();
  assert.equal(rendered.at(-1), "# Growing\n\n```ts\nconst snow = '雪';  \n```\n\n- Next item");
});

test("reset discards a queued paint and replay begins a fresh source", () => {
  const rendered = [], stream = streamingAnswer(view(element, source => rendered.push(source)));
  stream.append("old prefix");
  stream.reset();
  paint();
  assert.deepEqual(rendered, []);
  stream.append("replayed source");
  paint();
  assert.deepEqual(rendered, ["replayed source"]);
  stream.reset();
  stream.flush();
  assert.equal(rendered.length, 1);
});

test("terminal flush renders once and leaves no delayed paint to overwrite the terminal answer", () => {
  const rendered = [], stream = streamingAnswer(view(element, source => rendered.push(source)));
  stream.append("last received fragment");
  stream.flush();
  stream.flush();
  stream.reset();
  paint();
  assert.deepEqual(rendered, ["last received fragment"]);
  assert.equal(frames.size, 0);
});

test("selection and keyboard focus hold paints while terminal flush remains immediate", () => {
  const rendered = [];
  let selected = true, focused = false;
  const answer = { ownerDocument: { activeElement: null, getSelection: () => ({ isCollapsed: !selected, containsNode: () => true }) }, contains: () => focused };
  const stream = streamingAnswer(view(answer, source => rendered.push(source)));
  stream.append("held");
  paint();
  assert.deepEqual(rendered, []);
  selected = false; focused = true;
  stream.append(" and newer");
  paint();
  assert.deepEqual(rendered, []);
  focused = false;
  paint();
  assert.deepEqual(rendered, ["held and newer"]);
  selected = true;
  stream.append(" terminal");
  stream.flush();
  assert.deepEqual(rendered, ["held and newer", "held and newer terminal"]);
  assert.equal(frames.size, 0);
});

test("only a managed Resume control exempts focus; selected text still holds painting", () => {
  const rendered = [], resume = {}, other = {};
  let selected = false;
  const answer = { ownerDocument: { activeElement: other,
    getSelection: () => ({ isCollapsed: !selected, containsNode: () => true }) }, contains: () => true };
  const display = { ...view(answer, source => rendered.push(source)), preservesFocus: active => active === resume };
  const stream = streamingAnswer(display);
  stream.append("held"); paint(); assert.deepEqual(rendered, []);
  answer.ownerDocument.activeElement = resume;
  selected = true; paint(); assert.deepEqual(rendered, []);
  selected = false; paint(); assert.deepEqual(rendered, ["held"]);
  stream.reset(); assert.equal(frames.size, 0);
});

test("throws before or after view rendering retire resources without losing accumulated source", () => {
  for (const after of [false, true]) {
    const rendered = []; let resets = 0, fail = true;
    const display = { ...view(element, source => rendered.push(source)), reset() { resets++; } };
    const error = Error("paint callback failed");
    const stream = streamingAnswer(display, source => {
      if (fail && !after) throw error;
      display.render(source);
      if (fail) throw error;
    });
    stream.append("complete prefix");
    assert.throws(paint, actual => actual === error);
    assert.equal(resets, 1); assert.equal(frames.size, 0);
    fail = false; stream.append(" and tail"); paint();
    assert.equal(rendered.at(-1), "complete prefix and tail");
    stream.reset(); assert.equal(resets, 2); assert.equal(frames.size, 0);
  }
});
