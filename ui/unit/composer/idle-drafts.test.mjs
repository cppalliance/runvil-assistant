import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { idleDrafts, confirmsSubmittedInput } = await loadSource("composer/idle-drafts.ts");
const { MAX_IDLE_DRAFTS } = await loadSource("protocol.ts");
const { draftStorage } = await loadSource("chats/draft-storage.ts", { "./element": "./plain-composer.mjs" });

class Node {
  children = []; style = {}; textContent = ""; attributes = new Map(); classList = { toggle() {} };
  append(...nodes) { for (const node of nodes) { this.children.push(node); node.parent = this; } }
  setAttribute(name, value) { this.attributes.set(name, value); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = undefined; }
}
beforeEach(t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => new Node(), createElementNS: () => new Node() } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "document", previous); else delete globalThis.document; });
});
const chat = () => ({ id: crypto.randomUUID(), text: "", hasTurns: true, quotes: [], body: new Node(), queue: { messages: [], editing: false } });
function session(state = "unused", text = "Saved text") {
  const current = chat(), draft = { thread: current.id, submission: crypto.randomUUID(), text };
  const workspace = { online: false, chats: [current], active: current };
  let pending = false, writable = true, changes = 0;
  const restored = [], attempted = [];
  const owner = idleDrafts(workspace, {
    pending: () => pending, writable: () => writable, changed() { changes++; },
    restore(target, value, focus = false) {
      attempted.push(value);
      if (target.text || pending) return false;
      target.text = value; restored.push({ value, focus }); return true;
    },
  });
  owner.ready({ idleDrafts: [draft] }, [{ thread: draft.thread, submission: draft.submission, state }]);
  return { owner, workspace, current, draft, restored, attempted, setPending(value) { pending = value; }, setWritable(value) { writable = value; }, get changes() { return changes; } };
}
function settle(s) {
  s.owner.observed({ thread: s.current.id, id: "earlier-public-input" });
  s.workspace.online = true;
  s.owner.sync();
}

test("explicit new use refuses saved idle text and replaces only an otherwise unused identity", () => {
  const s = session();
  s.workspace.online = true;
  assert.equal(s.owner.prepareNew(s.current), false, "An unused receipt still has independently saved text");
  assert.match(s.owner.newMessageProblem(s.current), /Review or dismiss the saved composer message/);
  assert.equal(s.owner.submission(s.current), s.draft.submission);
  assert.deepEqual(s.owner.snapshot(), [s.draft]);
  s.owner.observed({ thread: s.current.id, id: s.draft.submission });
  const prior = s.owner.submission(s.current);
  s.current.text = "Newer text";
  assert.equal(s.owner.prepareNew(s.current), false);
  s.current.text = "";
  assert.equal(s.owner.submission(s.current), prior, "A rejected new use cannot rotate identity");
  s.setPending(true);
  assert.equal(s.owner.prepareNew(s.current), false);
  s.setPending(false);
  assert.equal(s.owner.prepareNew(s.current), true);
  const fresh = s.owner.submission(s.current);
  assert.notEqual(fresh, prior);
  assert.notEqual(fresh, s.draft.submission);
  assert.equal(s.current.text, "", "Preparing identity cannot restore or send text");
});

test("unseen idle text survives early snapshots and only restores after history and recovery settle", () => {
  const s = session();
  s.owner.sync();
  assert.deepEqual(s.owner.snapshot(), [s.draft]);
  assert.equal(s.current.text, "");
  assert.deepEqual(s.restored, []);
  settle(s);
  assert.equal(s.current.text, s.draft.text);
  assert.deepEqual(s.restored, [{ value: s.draft.text, focus: false }]);
  assert.equal(s.owner.submission(s.current), s.draft.submission);
  s.owner.sent({ thread: s.current.id, id: s.draft.submission });
  s.current.text = "";
  s.setPending(true);
  s.owner.sync();
  assert.deepEqual(s.owner.snapshot(), [s.draft], "socket submission cannot discard recovery evidence");
  assert.equal(s.current.body.children.length, 0);
  s.owner.observed({ thread: s.current.id, id: s.draft.submission });
  assert.deepEqual(s.owner.snapshot(), []);
  s.setPending(false);
  s.current.text = "Same text is a deliberate new message";
  assert.notEqual(s.owner.submission(s.current), s.draft.submission);
});

test("used and unavailable identities stay inert and never overwrite newer composer text", () => {
  for (const state of ["used", "unavailable"]) {
    const s = session(state, "  <img src=x> uncertain **text");
    s.current.text = "Newer draft";
    settle(s);
    assert.equal(s.current.text, "Newer draft");
    assert.deepEqual(s.restored, []);
    assert.deepEqual(s.owner.snapshot(), [s.draft]);
    const notice = s.current.body.children[0];
    assert.match(notice.children[0].textContent, /may already have been sent/);
    assert.match(notice.children[0].textContent, /not saved/);
    assert.equal(notice.children[1].textContent, s.draft.text, "reference text stays literal");
    assert.equal(notice.children[2].attributes.get("aria-label"), "Copy saved message");
    assert.equal(notice.children[3].disabled, true);
    notice.children[3].onclick();
    assert.deepEqual(s.attempted, [], "the owner must guard newer input even if a host restore were permissive");
    assert.equal(s.current.text, "Newer draft");
    notice.children[4].onclick();
    const next = s.owner.snapshot();
    assert.equal(next[0].text, "Newer draft");
    assert.notEqual(next[0].submission, s.draft.submission);
    assert.equal(s.current.body.children.length, 0);
  }
});

test("Use as new message requires an idle empty composer and allocates fresh identity without sending", () => {
  const s = session("used");
  settle(s);
  const use = s.current.body.children[0].children[3];
  s.setPending(true);
  use.onclick();
  assert.equal(s.current.text, "");
  s.setPending(false);
  use.onclick();
  assert.equal(s.current.text, s.draft.text);
  assert.deepEqual(s.restored, [{ value: s.draft.text, focus: true }]);
  assert.notEqual(s.owner.submission(s.current), s.draft.submission);
  assert.equal(s.current.body.children.length, 0);
});

test("exact visible input resolves only its matching record and preserves newer text", () => {
  const s = session("used");
  settle(s);
  s.current.text = "Newer text";
  s.owner.observed({ thread: s.current.id, id: "another" });
  assert.deepEqual(s.owner.snapshot(), [s.draft]);
  s.owner.observed({ thread: "another-chat", id: s.draft.submission });
  assert.deepEqual(s.owner.snapshot(), [s.draft]);
  s.owner.observed({ thread: s.current.id, id: s.draft.submission });
  const next = s.owner.snapshot()[0];
  assert.equal(next.text, "Newer text");
  assert.notEqual(next.submission, s.draft.submission);
  assert.equal(s.current.body.children.length, 0);
});

test("same-window offline edits survive Ready while attachments and queues never enter idle storage", () => {
  const s = session();
  settle(s);
  s.workspace.online = false;
  s.current.text = "Edited offline";
  s.owner.sync();
  s.owner.ready({ idleDrafts: [s.draft] }, [{ ...s.draft, state: "unused" }]);
  s.workspace.online = true;
  s.owner.sync();
  assert.equal(s.owner.snapshot()[0].text, "Edited offline");
  for (const field of ["selection", "mcp", "instructions"]) {
    s.current[field] = { private: "content" };
    assert.deepEqual(s.owner.snapshot(), []);
    delete s.current[field];
  }
  s.current.quotes.push("Private quote");
  assert.deepEqual(s.owner.snapshot(), []);
  s.current.quotes.length = 0;
  s.current.queue.messages.push({ text: "Queued text" });
  assert.deepEqual(s.owner.snapshot(), []);
});

test("capacity never silently drops older records and exact deletion scrubs retained text", () => {
  const s = session();
  settle(s);
  for (let i = 0; i < MAX_IDLE_DRAFTS; i++) {
    const extra = chat(); extra.text = "Extra";
    s.workspace.chats.push(extra);
    s.owner.observed({ thread: extra.id, id: "previous" });
  }
  assert.equal(s.owner.snapshot().length, MAX_IDLE_DRAFTS + 1);
  assert.match(s.owner.warning(), /64 idle messages/);
  s.workspace.chats.splice(0, 1);
  s.owner.forget(s.current.id);
  assert.equal(s.owner.snapshot().length, MAX_IDLE_DRAFTS);
  assert.equal(s.owner.warning(), "");
});

test("removing the last excluded context saves eligible text through a convergent refresh", () => {
  const current = chat(), workspace = { online: true, chats: [current], active: current };
  const writes = [];
  const owner = idleDrafts(workspace, {
    pending: () => false, writable: () => true, restore: () => false,
    changed() {
      writes.push(owner.snapshot());
      assert.ok(writes.length < 20, "remember/refresh must converge");
      owner.sync();
    },
  });
  owner.observed({ thread: current.id, id: "previous" });
  current.text = "Keep this follow-up";
  owner.sync();
  const saved = writes.at(-1)[0];
  for (const field of ["selection", "quotes"]) {
    current[field] = field === "quotes" ? ["quoted context"] : { files: [] };
    owner.sync();
    assert.deepEqual(writes.at(-1), []);
    const before = writes.length;
    if (field === "quotes") current.quotes = [];
    else delete current.selection;
    owner.sync();
    assert.equal(writes.length, before + 1);
    assert.deepEqual(writes.at(-1), [saved]);
    owner.sync();
    assert.equal(writes.length, before + 1, "unchanged refresh must not save again");
  }
  current.text = "Changed follow-up";
  owner.sync();
  assert.equal(writes.at(-1)[0].text, current.text);
});

test("only keyed durable thread events acknowledge admitted input", () => {
  for (const kind of ["permission", "permissionResolved", "approvalsForTurn", "toolStarted", "started", "output", "blocked", "steered", "update", "answer", "interruptedAnswer", "stopped"]) {
    assert.equal(confirmsSubmittedInput({ kind }), true, kind);
  }
  for (const kind of ["failed", "preview", "toolProgress"]) assert.equal(confirmsSubmittedInput({ kind }), false, kind);
});

test("archived or deletion-blocked chats retain saved text until an explicit restore makes editing available", () => {
  for (const state of ["unused", "used"]) {
    const s = session(state);
    s.setWritable(false);
    settle(s);
    assert.equal(s.current.text, "");
    assert.deepEqual(s.owner.snapshot(), [s.draft]);
    if (state === "used") {
      const controls = s.current.body.children[0].children;
      assert.equal(controls[3].disabled, true);
      controls[3].onclick(); controls[4].onclick();
      assert.equal(s.current.text, "");
      assert.deepEqual(s.owner.snapshot(), [s.draft]);
    }
    s.setWritable(true);
    s.owner.sync();
    if (state === "unused") assert.equal(s.current.text, s.draft.text);
    else assert.equal(s.current.text, "");
  }
});

test("typing then clearing during recovery wins over an older unused saved text", () => {
  const s = session();
  s.owner.sync();
  s.current.text = "Temporary edit";
  s.owner.sync();
  s.current.text = "";
  s.owner.sync();
  settle(s);
  assert.equal(s.current.text, "");
  assert.deepEqual(s.owner.snapshot(), []);
  assert.deepEqual(s.restored, []);
});

test("over-cap editor snapshots stay local until the user frees space and retries", t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: class {} });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "HTMLElement", previous); else delete globalThis.HTMLElement; });
  const s = session();
  settle(s);
  for (let i = 0; i < MAX_IDLE_DRAFTS; i++) {
    const extra = chat(); extra.text = "Extra";
    s.workspace.chats.push(extra);
    s.owner.observed({ thread: extra.id, id: "previous" });
  }
  const commands = [], appearance = { theme: "dark", sendKey: "enter", hidePinned: false, hideProjects: false, pinnedProjects: [] };
  const storage = draftStorage(s.workspace, {
    appearance: () => appearance, chatSettings: () => [], hasProject: () => false, restore() {},
  }, command => { commands.push(command); return true; }, () => {}, s.owner, { snapshot: () => ({ kind: "saveable", queues: [] }) });
  storage.restore({ items: [], chatSettings: [], idleDrafts: [], selected: null, appearance }, false);
  assert.equal(commands.length, 0);
  assert.match(storage.status(), /64 idle messages/);
  s.workspace.chats.splice(0, 1);
  s.workspace.active = undefined;
  s.owner.forget(s.current.id);
  storage.remember();
  assert.equal(commands.length, 1);
  assert.equal(commands[0].drafts.idleDrafts.length, MAX_IDLE_DRAFTS);
  assert.equal(storage.status(), "");
});

test("a newly verified unused receipt removes its old uncertainty notice even when typing wins the restore race", () => {
  const s = session("unavailable");
  settle(s);
  assert.equal(s.current.body.children.length, 1);
  s.workspace.online = false;
  s.current.text = "Edited before the reconnect refresh";
  s.owner.ready({ idleDrafts: [s.draft] }, [{ ...s.draft, state: "unused" }]);
  s.workspace.online = true;
  s.owner.sync();
  assert.equal(s.current.body.children.length, 0);
  assert.equal(s.owner.snapshot()[0].text, s.current.text);
  assert.deepEqual(s.restored, []);
});

test("clear/retype and attachment exclusion preserve the identity needed to reconcile an older saved snapshot", () => {
  for (const attach of [false, true]) {
    const s = session();
    settle(s);
    if (attach) s.current.selection = { kind: "ready", files: [{ private: "not persisted" }] };
    else s.current.text = "";
    assert.deepEqual(s.owner.snapshot(), []);
    s.current.text = s.draft.text;
    assert.equal(s.owner.submission(s.current), s.draft.submission,
      "the old on-disk copy must name the identity used by the next direct Send");
    if (attach) assert.deepEqual(s.owner.snapshot(), [], "attachment contents are still excluded");
    else assert.equal(s.owner.snapshot()[0].submission, s.draft.submission);
    s.owner.sent({ thread: s.current.id, id: s.draft.submission });
    assert.notEqual(s.owner.submission(s.current), s.draft.submission, "a later explicit attempt receives a new identity");
  }
});

test("unused identity is bound before restoration even when a newly attached image blocks plain text", () => {
  const s = session();
  s.current.selection = { kind: "ready", files: [{ image: "new selection" }] };
  settle(s);
  assert.equal(s.current.text, "");
  assert.equal(s.owner.submission(s.current), s.draft.submission);
  assert.deepEqual(s.owner.snapshot(), [s.draft], "unrestored text remains available until admission evidence");
  s.owner.sent({ thread: s.current.id, id: s.draft.submission });
  s.owner.observed({ thread: s.current.id, id: s.draft.submission });
  assert.deepEqual(s.owner.snapshot(), []);
});
