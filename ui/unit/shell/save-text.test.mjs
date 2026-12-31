import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadSource } from "../load-source.mjs";
import { Node, saveFixture } from "./save-text.mjs";
const { saveTextCopy, textSaveNotice } = await loadSource("shell/save-text.ts");
const { chatExports } = await loadSource("chats/chat-export.ts", { "./conversation-copy": "./shell/save-text.mjs" });

test("save sends exact captured text and a suggestion, with one dialog across callers", async t => {
  const fixture = saveFixture(t);
  let finish;
  fixture.setHandler(() => new Promise(resolve => { finish = resolve; }));
  const copy = { text: "雪\r\n\ttrailing  \n", suggestedName: "../label.md" };
  const pending = saveTextCopy(copy);
  assert.deepEqual(await saveTextCopy({ text: "other", suggestedName: "other.txt" }), { kind: "busy" });
  assert.deepEqual(fixture.calls, [{ command: "save_text_copy", args: copy }]);
  finish({ kind: "saved" });
  assert.deepEqual(await pending, { kind: "saved" });
});

test("failed or malformed IPC is unconfirmed and never retries, while native failure is definite", async t => {
  const fixture = saveFixture(t);
  for (const answer of [{ kind: "noSelection" }, { kind: "writeFailed" }, { kind: "busy" }, { kind: "saved", path: "unexpected" }]) {
    fixture.setHandler(async () => answer);
    assert.deepEqual(await saveTextCopy({ text: "", suggestedName: "empty.txt" }), "path" in answer ? { kind: "unconfirmed" } : answer);
  }
  fixture.setHandler(async () => { throw Error("reply lost"); });
  assert.deepEqual(await saveTextCopy({ text: "body", suggestedName: "copy.txt" }), { kind: "unconfirmed" });
  assert.equal(fixture.calls.length, 5);
});

test("notice retries the captured snapshot explicitly and clear invalidates late results and stale retry", async t => {
  const fixture = saveFixture(t), host = new Node("main"), owner = textSaveNotice(host);
  t.after(owner.clear);
  const notice = host.children[0], [message, retry] = notice.children;
  const copy = { text: "original", suggestedName: "conversation.md" };
  fixture.setHandler(async () => ({ kind: "writeFailed" }));
  await owner.save(copy);
  copy.text = "changed later";
  assert.match(message.textContent, /Could not save/);
  retry.onclick(); await setImmediate();
  assert.equal(fixture.calls[1].args.text, "original");
  let prevented = 0;
  retry.onkeydown({ repeat: true, preventDefault() { prevented++; } });
  retry.onkeydown({ isComposing: true, preventDefault() { prevented++; } });
  assert.equal(prevented, 2);
  let finish;
  fixture.setHandler(() => new Promise(resolve => { finish = resolve; }));
  const pending = owner.save(copy);
  const staleRetry = retry.onclick;
  owner.clear(); staleRetry?.();
  finish({ kind: "saved" }); await pending;
  assert.equal(notice.hidden, true);
  assert.equal(fixture.calls.length, 3);
});

test("a new surface dismisses the old notice and no-selection permits a fresh explicit dialog", async t => {
  const fixture = saveFixture(t), a = new Node("main"), b = new Node("section");
  const first = textSaveNotice(a), second = textSaveNotice(b);
  t.after(() => { first.clear(); second.clear(); });
  fixture.setHandler(async () => ({ kind: "noSelection" }));
  await first.save({ text: "A", suggestedName: "A.md" });
  assert.match(a.children[0].children[0].textContent, /No file was selected/);
  await second.save({ text: "B", suggestedName: "B.txt" });
  assert.equal(a.children[0].hidden, true);
  a.children[0].children[1].onclick?.();
  assert.equal(fixture.calls.length, 2);
});

test("a detached retry handler cannot save a new snapshot after its owner is reused", async t => {
  const fixture = saveFixture(t), host = new Node("main"), owner = textSaveNotice(host);
  t.after(owner.clear);
  fixture.setHandler(async () => ({ kind: "writeFailed" }));
  await owner.save({ text: "A", suggestedName: "A.txt" });
  const oldRetry = host.children[0].children[1].onclick;
  owner.clear();
  await owner.save({ text: "B", suggestedName: "B.txt" });
  oldRetry(); await setImmediate();
  assert.equal(fixture.calls.length, 2);
  host.children[0].children[1].onclick(); await setImmediate();
  assert.equal(fixture.calls[2].args.text, "B");
});

test("caller invalidation suppresses a late result and prevents a stale explicit retry", async t => {
  const fixture = saveFixture(t), host = new Node("main"), owner = textSaveNotice(host);
  t.after(owner.clear);
  let valid = true;
  fixture.setHandler(async () => ({ kind: "writeFailed" }));
  await owner.save({ text: "A", suggestedName: "A.txt" }, () => valid);
  valid = false;
  host.children[0].children[1].onclick();
  assert.equal(host.children[0].hidden, true);
  assert.equal(fixture.calls.length, 1);
  let finish;
  fixture.setHandler(() => new Promise(resolve => { finish = resolve; }));
  valid = true;
  const pending = owner.save({ text: "B", suggestedName: "B.txt" }, () => valid);
  valid = false;
  finish({ kind: "saved" }); await pending;
  assert.equal(host.children[0].hidden, true);
});

test("chat export captures loaded source and permanently invalidates target removal or archive transitions", async () => {
  const chat = { id: "A", hasTurns: true, button: { textContent: "Title" }, body: { source: "Loaded" } };
  const workspace = { chats: [chat] }, saved = [], copied = [];
  let archived = false, pending = false, cleared = 0, finish;
  const exports = chatExports(workspace, {
    pending: () => pending, archived: () => archived,
    copyMarkdown: async text => { copied.push(text); },
    save: { clear() { cleared++; }, save(copy, valid) { saved.push({ copy, valid }); return new Promise(resolve => { finish = resolve; }); } },
  });
  const actions = exports.actions(() => chat);
  actions.copyMarkdown(); await setImmediate();
  assert.deepEqual(copied, ["# Title\n\nLoaded\n"]);
  actions.saveMarkdown(); actions.saveMarkdown();
  chat.body.source = "Later content";
  assert.equal(saved.length, 1);
  assert.equal(saved[0].copy.text, "# Title\n\nLoaded\n");
  archived = true; exports.sync(); archived = false; exports.sync();
  assert.equal(saved[0].valid(), false, "archive then restore cannot revive an old attempt");
  assert.equal(cleared, 1);
  finish(); await setImmediate();
  actions.saveMarkdown();
  workspace.chats = []; exports.sync(); workspace.chats = [chat]; exports.sync();
  assert.equal(saved[1].valid(), false, "removal then reinsertion cannot revive an old attempt");
  finish(); await setImmediate();
  pending = true;
  assert.equal(actions.canCopy(), false);
  actions.saveMarkdown(); assert.equal(saved.length, 2);
});
