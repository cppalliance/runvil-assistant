import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { searchReturn } = await loadSource("chats/chat-search.ts");

function fixture(t) {
  const editor = { value: "Draft A", selectionStart: 2, selectionEnd: 5, selectionDirection: "backward",
    setSelectionRange(start, end, direction) { Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction }); } };
  globalThis.document = { activeElement: editor };
  t.after(() => { delete globalThis.document; });
  let active, approval = false;
  const calls = [];
  const items = ["A", "B", "C", "D"].map(title => ({
    identity: {}, title, draft: "Draft " + title, body: { parentElement: { scrollTop: 120 } },
    choose(_row, accepted) {
      active = this;
      editor.value = this.draft;
      editor.selectionStart = editor.selectionEnd = this.draft.length;
      document.activeElement = approval ? {} : editor;
      this.body.parentElement.scrollTop = 900;
      calls.push(this.title);
      accepted?.();
    },
  }));
  active = items[0];
  const owner = searchReturn(editor, () => items.map(item => ({ ...item, current: item.identity === active?.identity,
    choose: item.choose.bind(item) })));
  const visit = target => owner.begin()(target, accepted => target.choose(undefined, accepted));
  return { owner, items, editor, calls, visit, select(item) { active = item; }, approval() { approval = true; } };
}

test("one origin survives consecutive result exploration and returns exact text selection/reading position once", t => {
  const f = fixture(t), [a, b, c] = f.items;
  assert.equal(f.owner.action(), undefined);
  f.visit(b); f.visit(c);
  assert.equal(f.owner.action().title, "A");
  const action = f.owner.action(); action.run(); action.run();
  assert.deepEqual(f.calls, ["B", "C", "A"]);
  assert.deepEqual([f.editor.value, f.editor.selectionStart, f.editor.selectionEnd, f.editor.selectionDirection], ["Draft A", 2, 5, "backward"]);
  assert.equal(a.body.parentElement.scrollTop, 120);
  assert.equal(f.owner.action(), undefined);
});

test("cancel and same-chat matches keep origin; a search from an unrelated chat replaces it", t => {
  const f = fixture(t), [, b, c, d] = f.items;
  f.visit(b);
  f.owner.begin(); // canceled
  f.visit(b);
  assert.equal(f.owner.action().title, "A");
  f.select(d); f.editor.value = d.draft;
  f.visit(c);
  assert.equal(f.owner.action().title, "D");
});

test("failed or superseded archive selection cannot admit an origin, and success is acknowledged once", t => {
  const f = fixture(t), [, b, c] = f.items;
  let accepted;
  f.owner.begin()(b, done => { accepted = done; });
  assert.equal(f.owner.action(), undefined);
  accepted(); // destination was never actually selected
  assert.equal(f.owner.action(), undefined);
  f.owner.begin(); // cancel/reopen invalidates the prior asynchronous attempt
  f.select(b); accepted();
  assert.equal(f.owner.action(), undefined);
  f.visit(c);
  assert.equal(f.owner.action().title, "B");
  accepted();
  assert.equal(f.owner.action().title, "B");
});

test("a superseded opening cannot even invoke an old selection operation", t => {
  const f = fixture(t), [, b] = f.items;
  const stale = f.owner.begin();
  f.owner.begin();
  stale(b, () => { throw new Error("Stale selection invoked"); });
  assert.equal(f.owner.action(), undefined);
});

test("removed/replaced origins and old action closures stay inert; explicit restore can make a retained origin available", t => {
  const f = fixture(t), [a, b, c] = f.items;
  f.visit(b); const before = f.owner.action();
  a.archived = true; assert.equal(f.owner.action(), undefined); before.run();
  assert.deepEqual(f.calls, ["B"]);
  a.archived = false;
  assert.equal(f.owner.action().title, "A");
  const stale = f.owner.action();
  f.owner.begin(); stale.run(); assert.deepEqual(f.calls, ["B"]);
  const current = f.owner.action(); f.select(c); current.run();
  assert.deepEqual(f.calls, ["B"]);
  f.select(b);
  f.items[0] = { ...a, identity: {} };
  assert.equal(f.owner.action(), undefined);
  before.run(); assert.deepEqual(f.calls, ["B"]);
});

test("Return never steals approval focus/scroll or overwrites a changed draft selection", t => {
  const f = fixture(t), [a, b] = f.items;
  f.visit(b); a.draft = "New background draft";
  f.owner.action().run();
  assert.equal(f.editor.value, "New background draft");
  assert.equal(f.editor.selectionStart, a.draft.length);
  assert.equal(a.body.parentElement.scrollTop, 120);
  f.visit(b); f.approval(); f.owner.action().run();
  assert.notEqual(document.activeElement, f.editor);
  assert.equal(a.body.parentElement.scrollTop, 900);
});

test("Return is unavailable while origin is already current and delayed actions cannot rewind its caret", t => {
  const f = fixture(t), [a, b] = f.items;
  f.visit(b); const action = f.owner.action();
  f.select(a); f.editor.selectionStart = 6;
  assert.equal(f.owner.action(), undefined); action.run();
  assert.equal(f.editor.selectionStart, 6);
  assert.deepEqual(f.calls, ["B"]);
});


test("an excursion captured before a different search scope retains its original draft range and reading position", t => {
  const f = fixture(t), [a, b] = f.items;
  const visit = f.owner.begin();
  f.editor.selectionStart = f.editor.selectionEnd = 0;
  a.body.parentElement.scrollTop = 777;
  assert.equal(f.owner.action(), undefined, "Capturing and switching scope cannot admit an origin");
  visit(b, accepted => b.choose(undefined, accepted));
  f.owner.action().run();
  assert.deepEqual([f.editor.selectionStart, f.editor.selectionEnd, f.editor.selectionDirection], [2, 5, "backward"]);
  assert.equal(a.body.parentElement.scrollTop, 120);
});
