import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { insertProjectMentions } = await loadSource("files/file-mentions.ts");
const paths = ["/project/b.txt", "/project/Guide [A].txt", "/project/b.txt"];
const replacement = "[b.txt](/project/b.txt) [Guide \\[A\\].txt](/project/Guide [A].txt)";

function fixture(t) {
  const priorInput = Object.getOwnPropertyDescriptor(globalThis, "InputEvent");
  globalThis.InputEvent = class extends Event { constructor(type, options) { super(type, options); this.data = options.data; this.inputType = options.inputType; } };
  t.after(() => { if (priorInput) Object.defineProperty(globalThis, "InputEvent", priorInput); else delete globalThis.InputEvent; });
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  const commands = [], events = [];
  const prompt = {
    value: "Review this please", selectionStart: 7, selectionEnd: 11, selectionDirection: "backward",
    isConnected: true, disabled: false, readOnly: false, inert: false, visible: true,
    closest(selector) { return selector === "[inert]" && this.inert ? this : null; },
    checkVisibility() { return this.visible; },
    focus() { document.activeElement = this; },
    setRangeText(text, start, end, mode) {
      assert.equal(mode, "end");
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
      this.selectionStart = this.selectionEnd = start + text.length;
      this.selectionDirection = "none";
    },
    setSelectionRange(start, end, direction = "none") { Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction }); },
    addEventListener() {}, removeEventListener() {},
    dispatchEvent(event) { if (event.type === "input") events.push(event.type); },
  };
  let native = false, current = true, reveal = () => {};
  globalThis.document = { activeElement: null, execCommand(command, ui, text) {
    commands.push({ command, ui, text });
    if (typeof native === "function") return native(text);
    if (native) prompt.setRangeText(text, prompt.selectionStart, prompt.selectionEnd, "end");
    return native;
  } };
  t.after(() => { if (saved) Object.defineProperty(globalThis, "document", saved); else delete globalThis.document; });
  return { prompt, commands, events,
    native: value => { native = value; }, current: value => { current = value; }, reveal: action => { reveal = action; },
    add: (values = paths) => insertProjectMentions(prompt, values, { current: () => current, reveal: () => reveal() }),
    snapshot: () => [prompt.value, prompt.selectionStart, prompt.selectionEnd, prompt.selectionDirection],
  };
}

test("one native insertion replaces the selection, escapes exact paths and deduplicates in first-use order", t => {
  const f = fixture(t); f.native(true);
  assert.deepEqual(f.add(), { kind: "added" });
  assert.equal(f.prompt.value, "Review " + replacement + " please");
  assert.deepEqual(f.commands, [{ command: "insertText", ui: false, text: replacement }]);
  assert.deepEqual(f.events, ["input"]);
});

test("unsupported native editing falls back to one range replacement and one input event", t => {
  const f = fixture(t);
  assert.deepEqual(f.add(), { kind: "added" });
  assert.equal(f.prompt.value, "Review " + replacement + " please");
  assert.deepEqual(f.events, ["input"]); assert.equal(f.commands.length, 1);
});

test("invalid exact paths and UTF-8 size refusal preserve text, directional selection and focus", t => {
  const f = fixture(t); f.reveal(() => assert.fail("invalid insertion must not reveal"));
  for (const invalid of [[], ["relative.txt"], ["/project/../x"], ["/project/a\\b"], ["/project/a", "/other/b"]]) {
    const before = f.snapshot(); assert.equal(f.add(invalid).kind, "blocked"); assert.deepEqual(f.snapshot(), before);
  }
  f.prompt.value = "é".repeat(32760); f.prompt.selectionStart = f.prompt.selectionEnd = f.prompt.value.length;
  const before = f.snapshot(); assert.match(f.add().message, /64 KB/u); assert.deepEqual(f.snapshot(), before);
  assert.equal(document.activeElement, null); assert.deepEqual(f.commands, []);
});

test("read-only, disabled, disconnected and stale drafts refuse before reveal", t => {
  const f = fixture(t); f.reveal(() => assert.fail("unwritable insertion must not reveal"));
  for (const [key, value] of [["readOnly", true], ["disabled", true], ["isConnected", false]]) {
    const old = f.prompt[key], before = f.snapshot(); f.prompt[key] = value;
    assert.equal(f.add().kind, "blocked"); assert.deepEqual(f.snapshot(), before); f.prompt[key] = old;
  }
  f.current(false); assert.equal(f.add().kind, "blocked"); assert.deepEqual(f.commands, []);
});

test("reveal may remove narrow-view inertness, but changed context, range or visibility is not overwritten", t => {
  const f = fixture(t); f.prompt.inert = true;
  assert.equal(f.add().kind, "blocked"); assert.deepEqual(f.commands, []);
  f.reveal(() => { f.prompt.inert = false; f.prompt.selectionEnd = 10; });
  assert.equal(f.add().kind, "blocked"); assert.equal(f.prompt.selectionEnd, 10); assert.deepEqual(f.commands, []);
  f.reveal(() => { f.prompt.value = "new draft"; f.current(false); });
  assert.equal(f.add().kind, "blocked"); assert.equal(f.prompt.value, "new draft"); assert.deepEqual(f.commands, []);
});

test("focus handlers and failed native edits cannot retarget insertion or restore over newer state", t => {
  const f = fixture(t);
  f.prompt.focus = () => { document.activeElement = f.prompt; f.prompt.value = "focus changed draft"; };
  assert.equal(f.add().kind, "blocked"); assert.equal(f.prompt.value, "focus changed draft"); assert.deepEqual(f.commands, []);
  f.prompt.focus = () => { document.activeElement = f.prompt; };
  f.native(() => { f.prompt.value = "native handler changed draft"; return false; });
  assert.equal(f.add().kind, "blocked"); assert.equal(f.prompt.value, "native handler changed draft"); assert.deepEqual(f.events, []);
});

test("refused focus cannot edit, while a thrown unsupported command can fall back atomically", t => {
  const f = fixture(t); f.prompt.focus = () => {};
  assert.equal(f.add().kind, "blocked"); assert.deepEqual(f.commands, []);
  f.prompt.focus = () => { document.activeElement = f.prompt; };
  f.native(() => { throw new Error("unsupported"); });
  assert.equal(f.add().kind, "added"); assert.equal(f.prompt.value, "Review " + replacement + " please");
  assert.deepEqual(f.events, ["input"]);
});
