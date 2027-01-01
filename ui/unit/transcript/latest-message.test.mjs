import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { latestMessage } = await loadSource("transcript/latest-message.ts");

function fixture(t) {
  const names = ["document", "ResizeObserver", "matchMedia"];
  const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const calls = [], listeners = new Map(), observed = new Set(), body = {};
  let reduced = false, resize;
  const transcript = { hidden: false, firstElementChild: body, scrollHeight: 1200, clientHeight: 400, scrollTop: 800,
    classList: { toggle(name, value) { transcript[name] = value; } },
    addEventListener(type, run) { listeners.set(type, run); },
    scrollTo(options) {
      calls.push(options);
      if (options.behavior === "instant") this.scrollTop = Math.min(options.top, this.scrollHeight - this.clientHeight);
    },
  };
  const prompt = { focuses: 0, focus(options) { this.focuses++; this.options = options; document.activeElement = this; } };
  const button = { attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } };
  globalThis.document = { activeElement: prompt };
  globalThis.matchMedia = () => ({ matches: reduced });
  globalThis.ResizeObserver = class {
    constructor(run) { resize = run; }
    observe(node) { observed.add(node); }
    unobserve(node) { observed.delete(node); }
  };
  const view = latestMessage(transcript, prompt, button); view.observe(body); view.sync();
  t.after(() => { for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  return { view, transcript, body, prompt, button, calls, observed,
    resize: () => resize(), reduced: value => { reduced = value; },
    gap(value) { transcript.scrollTop = transcript.scrollHeight - transcript.clientHeight - value; transcript.onscroll(); },
    emit(type, extra = {}) {
      const event = { target: transcript, deltaX: 0, deltaY: 40, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; }, ...extra };
      listeners.get(type)(event); return event;
    },
  };
}

test("pinned geometry uses 10px while the latest cue retains its independent 96px threshold", t => {
  const f = fixture(t);
  for (const [gap, pinned, hidden] of [[9, true, true], [10, false, true], [96, false, true], [97, false, false]]) {
    f.gap(gap);
    assert.equal(f.view.pinnedToBottom(), pinned, String(gap));
    assert.equal(f.button.attributes["aria-hidden"], String(hidden));
    assert.equal(f.button.tabIndex, hidden ? -1 : 0);
  }
  f.transcript.scrollHeight += 100; f.resize();
  assert.equal(f.view.pinnedToBottom(), false);
  assert.deepEqual(f.calls, [], "geometry and visibility do not scroll");
  f.transcript.hidden = true; document.activeElement = f.button; f.view.sync();
  assert.equal(f.button.attributes["aria-hidden"], "true");
  assert.equal(document.activeElement, f.prompt);
  assert.deepEqual(f.prompt.options, { preventScroll: true });
});

test("wheel and pointer cancel only the owned latest jump without consuming nested input", t => {
  const f = fixture(t); f.gap(500);
  f.emit("wheel"); f.emit("pointerdown"); assert.deepEqual(f.calls, []);
  f.button.onclick();
  assert.equal(f.view.pinnedToBottom(), false, "starting a jump never changes the geometry query");
  assert.equal(document.activeElement, f.prompt);
  for (const extra of [{ ctrlKey: true }, { deltaX: 60 }, { defaultPrevented: true }]) f.emit("wheel", extra);
  assert.equal(f.calls.length, 1);
  f.transcript.scrollTop = 430;
  const code = { scrollTop: 100, scrollLeft: 30 };
  const wheel = f.emit("wheel", { target: code });
  assert.equal(wheel.defaultPrevented, false);
  assert.deepEqual(code, { scrollTop: 100, scrollLeft: 30 });
  assert.deepEqual(f.calls.at(-1), { top: 430, behavior: "instant" });
  f.emit("wheel"); f.emit("pointerdown"); assert.equal(f.calls.length, 2);
  f.button.onclick(); f.transcript.scrollTop = 500;
  assert.equal(f.emit("pointerdown", { target: code }).defaultPrevented, false);
  assert.deepEqual(f.calls.at(-1), { top: 500, behavior: "instant" });
});

test("completion, reduced motion and chat departure retire only the current jump", t => {
  const f = fixture(t); f.gap(500); f.button.onclick();
  f.transcript.scrollTop = 800; f.emit("scrollend"); f.emit("wheel");
  assert.equal(f.calls.length, 1, "a completed jump no longer cancels ordinary scrolling");
  f.gap(500); f.reduced(true); f.button.onclick();
  assert.deepEqual(f.calls.at(-1), { top: 1200, behavior: "instant" });
  assert.equal(f.view.pinnedToBottom(), true);
  const count = f.calls.length; f.emit("pointerdown"); assert.equal(f.calls.length, count);
  f.reduced(false); f.gap(500); f.button.onclick();
  f.view.unobserve({}); assert.equal(f.calls.at(-1).behavior, "smooth");
  f.view.unobserve(f.body); assert.equal(f.calls.at(-1).behavior, "instant");
  assert.equal(f.observed.has(f.body), false);
  f.transcript.firstElementChild = {}; f.view.observe(f.transcript.firstElementChild); f.view.sync();
  const departed = f.calls.length; f.emit("scrollend"); f.emit("wheel"); assert.equal(f.calls.length, departed);
  f.button.onclick(); f.emit("scrollend"); f.transcript.scrollTop = 350; f.emit("wheel");
  assert.deepEqual(f.calls.at(-1), { top: 350, behavior: "instant" }, "a late old scrollend cannot retire a newer unfinished jump");
});
