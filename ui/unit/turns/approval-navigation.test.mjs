import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { approvalNavigator } = await loadSource("turns/approval-navigation.ts");
const { commandPalette } = await loadSource("shell/command-palette.ts");

function fixture(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  const state = { starting: false, modal: false, popover: false };
  globalThis.document = {
    body: { hasAttribute: () => state.starting },
    querySelector: () => state.modal || state.popover ? {} : null,
  };
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else delete globalThis.document;
  });
  const workspace = { chats: [], active: undefined, online: true };
  const live = [], calls = [];
  function add(name, review = true) {
    const chat = { id: name, button: { textContent: name } };
    workspace.chats.push(chat);
    const card = {
      isConnected: false, visible: false, inert: false,
      checkVisibility() { return this.visible; },
      closest() { return this.inert ? {} : null; },
      scrollIntoView() { calls.push(["scroll", name]); },
      focus() { calls.push(["focus", name]); },
    };
    const turn = { chat, key: { thread: name, id: "turn" }, seen: 1,
      review: review ? { step: 2, request: 3 } : undefined,
      view: { activity: { approval: review ? card : undefined } } };
    live.push(turn);
    return { chat, turn, card };
  }
  function select(chat) {
    calls.push(["select", workspace.active?.id, chat.id]);
    workspace.active = chat;
    const card = live.find(turn => turn.chat === chat)?.view.activity.approval;
    if (card) { card.isConnected = true; card.visible = true; }
    state.afterSelect?.();
  }
  const navigation = approvalNavigator(workspace, () => live, select);
  return { workspace, state, live, calls, add, select, navigation };
}

test("review is current-first; next follows newest-first chat order and wraps", t => {
  const f = fixture(t);
  const a = f.add("a"), b = f.add("b"), c = f.add("c");
  f.live.reverse(); // Turn arrival order does not choose navigation order.
  f.workspace.active = b.chat;
  assert.equal(f.navigation.review().title, "Review approval: b");
  f.navigation.next().run();
  assert.equal(f.workspace.active, a.chat);
  f.navigation.next().run();
  assert.equal(f.workspace.active, c.chat);
  f.navigation.next().run();
  assert.equal(f.workspace.active, b.chat);
  b.turn.review = undefined;
  assert.equal(f.navigation.review().title, "Review approval: c");
});

test("zero and one targets neither execute work nor redundantly reselect a visible current card", t => {
  const f = fixture(t);
  assert.equal(f.navigation.next(), undefined);
  const a = f.add("a");
  f.navigation.next().run();
  assert.equal(f.workspace.active, a.chat);
  f.calls.length = 0;
  f.navigation.next().run();
  assert.deepEqual(f.calls, [["scroll", "a"], ["focus", "a"]]);
  a.card.inert = true;
  f.calls.length = 0;
  f.navigation.review().run();
  assert.deepEqual(f.calls, [["select", "a", "a"]]);
});

test("palette identity stays stable only for the same pending turn, chat and review card", t => {
  const f = fixture(t);
  const a = f.add("a");
  const original = f.navigation.next();
  assert.equal(f.navigation.next().id, original.id);
  a.turn.view.activity.approval = { ...a.card };
  const recreated = f.navigation.next();
  assert.notEqual(recreated.id, original.id);
  original.run();
  assert.deepEqual(f.calls, []);
  f.live[0] = { ...a.turn };
  const resumed = f.navigation.next();
  assert.notEqual(resumed.id, recreated.id);
  recreated.run();
  assert.deepEqual(f.calls, []);
  assert.equal(f.navigation.next().id, resumed.id);
});

test("the real palette cannot resolve an old row to a recreated review card before or after close", t => {
  const f = fixture(t);
  const a = f.add("a");
  class Node {
    children = []; value = "";
    setAttribute() {} removeAttribute() {} scrollIntoView() {}
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
  }
  document.createElement = document.createElementNS = () => new Node();
  const input = new Node(), results = new Node(), empty = new Node();
  const panel = { querySelector: selector => ({ input, '[role="listbox"]': results, '[role="status"]': empty })[selector] };
  const view = commandPalette(panel, () => {
    const action = f.navigation.next();
    return action ? [{ id: action.id, title: action.title, run: () => action.run() }] : [];
  });
  let finish;
  const open = () => {
    finish = undefined;
    f.state.modal = true;
    view.begin();
    view.enter({ current: () => f.state.modal, finish(callback) { f.state.modal = false; finish = callback; } });
  };
  const enter = () => input.onkeydown({ key: "Enter", preventDefault() {} });
  open();
  a.turn.view.activity.approval = { ...a.card };
  enter();
  assert.equal(finish, undefined, "A replaced card invalidates the displayed row before selection");
  assert.deepEqual(f.calls, []);
  open(); enter();
  assert.equal(typeof finish, "function");
  a.turn.view.activity.approval = { ...a.card };
  finish();
  assert.deepEqual(f.calls, [], "A replaced card cannot be reacquired during the close handoff");
  open(); enter(); finish();
  assert.deepEqual(f.calls, [["select", undefined, "a"], ["scroll", "a"], ["focus", "a"]]);
});

test("a captured offer rejects exact turn, review, card, membership and connection changes without retargeting", t => {
  const f = fixture(t);
  const target = f.add("target");
  f.add("other");
  f.workspace.active = target.chat;
  const changes = [
    () => { target.turn.review = { step: 2, request: 4 }; },
    () => { target.turn.review = undefined; },
    () => { target.turn.key = { thread: "target", id: "other" }; },
    () => { target.turn.view.activity.approval = { ...target.card }; },
    () => { target.turn.stopping = true; },
    () => { target.turn.replay = { through: 2 }; },
    () => { f.workspace.online = false; },
    () => { f.workspace.chats = f.workspace.chats.filter(chat => chat !== target.chat); },
    () => { f.live[0] = { ...target.turn }; },
  ];
  for (const change of changes) {
    target.turn.review = { step: 2, request: 3 };
    target.turn.key = { thread: "target", id: "turn" };
    target.turn.view.activity.approval = target.card;
    target.turn.stopping = false;
    target.turn.replay = undefined;
    f.workspace.online = true;
    if (!f.workspace.chats.includes(target.chat)) f.workspace.chats.unshift(target.chat);
    f.live[0] = target.turn;
    const action = f.navigation.review();
    change();
    action.run();
    assert.deepEqual(f.calls, []);
  }
});

test("execution rechecks startup/modal/popover and captures the actual departing chat through select", t => {
  const f = fixture(t);
  const a = f.add("a"), b = f.add("b"), c = f.add("c", false);
  f.workspace.active = b.chat;
  const action = f.navigation.next();
  f.workspace.active = c.chat;
  for (const key of ["starting", "modal", "popover"]) {
    f.state[key] = true;
    action.run();
    assert.deepEqual(f.calls, []);
    f.state[key] = false;
  }
  action.run();
  assert.equal(f.workspace.active, a.chat);
  assert.deepEqual(f.calls, [["select", "c", "a"], ["scroll", "a"], ["focus", "a"]]);
});

test("synchronous selection must retain the exact target and usable card before focus", t => {
  const f = fixture(t);
  const a = f.add("a"), b = f.add("b");
  for (const change of [
    () => { f.workspace.active = b.chat; },
    () => { a.turn.review = undefined; },
    () => { a.card.isConnected = false; },
    () => { a.card.visible = false; },
    () => { a.card.inert = true; },
    () => { f.state.modal = true; },
  ]) {
    f.workspace.active = b.chat;
    a.turn.review = { step: 2, request: 3 };
    a.card.inert = false;
    f.state.modal = false;
    f.calls.length = 0;
    f.state.afterSelect = change;
    f.navigation.next().run();
    assert.deepEqual(f.calls, [["select", "b", "a"]]);
  }
});

test("catch-up, offline, stopping, missing cards and removed chats are not offered", t => {
  const f = fixture(t);
  const a = f.add("a");
  a.turn.replay = { through: 2 };
  assert.equal(f.navigation.next(), undefined);
  a.turn.seen = 2;
  assert.ok(f.navigation.next());
  for (const change of [
    () => { f.workspace.online = false; },
    () => { a.turn.stopping = true; },
    () => { a.turn.view.activity.approval = undefined; },
    () => { f.workspace.chats.length = 0; },
  ]) {
    change();
    assert.equal(f.navigation.next(), undefined);
    f.workspace.online = true;
    a.turn.stopping = false;
    a.turn.view.activity.approval = a.card;
  }
});
