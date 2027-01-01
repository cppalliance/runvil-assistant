import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { chatNavigation } = await loadSource("chats/chat-navigation.ts");
function setup() {
  const chats = Array.from({ length: 105 }, (_, i) => ({ id: String(i), button: { textContent: `Chat ${i}` } }));
  const workspace = { chats, active: undefined, project: null }, unavailable = new Set();
  let blocked = false, refuse = false;
  const selected = [];
  const nav = chatNavigation(workspace, chat => !unavailable.has(chat), chat => {
    if (refuse) return;
    selected.push(chat);
    workspace.active = chat;
    nav.record();
  }, () => blocked);
  const visit = chat => { workspace.active = chat; nav.record(); };
  return { nav, visit, workspace, chats, unavailable, selected, block: value => { blocked = value; }, refuse: value => { refuse = value; } };
}
test("visits traverse both ways, suppress selection records and truncate a new branch", () => {
  const { nav, visit, chats, workspace } = setup();
  assert.equal(nav.back(), undefined);
  for (const chat of chats.slice(0, 3)) visit(chat);
  nav.back().run(); assert.equal(workspace.active, chats[1]);
  nav.back().run(); assert.equal(workspace.active, chats[0]);
  assert.equal(nav.back(), undefined);
  nav.forward().run(); assert.equal(workspace.active, chats[1]);
  visit(chats[3]); assert.equal(nav.forward(), undefined);
  nav.back().run(); assert.equal(workspace.active, chats[1]);
});
test("empty project landings do not become destinations; allocated unsent chats do", () => {
  const { nav, visit, chats, workspace } = setup();
  visit(chats[0]); visit(chats[0]); assert.equal(nav.back(), undefined);
  workspace.project = "project"; visit(undefined);
  assert.equal(nav.forward(), undefined);
  nav.back().run(); assert.equal(workspace.active, chats[0]);
  visit(chats[1]); nav.back().run(); assert.equal(workspace.active, chats[0]);
});
test("offered traversal identity survives recomputation but expires after a new visit", () => {
  const { nav, visit, chats, selected } = setup();
  visit(chats[0]); visit(chats[1]);
  const old = nav.back(); assert.equal(old.id, nav.back().id);
  visit(chats[2]); assert.notEqual(old.id, nav.back().id);
  old.run(); assert.deepEqual(selected, []);
});
test("stale or blocked offers refuse without retargeting; fresh offers skip unavailable objects", () => {
  for (const kind of ["removed", "replaced", "archived", "blocked", "departed"]) {
    const f = setup(); f.chats.slice(0, 3).forEach(f.visit);
    const old = f.nav.back();
    if (kind === "removed") f.workspace.chats.splice(1, 1);
    if (kind === "replaced") f.workspace.chats[1] = { ...f.chats[1] };
    if (kind === "archived") f.unavailable.add(f.chats[1]);
    if (kind === "blocked") f.block(true);
    if (kind === "departed") f.workspace.active = f.chats[3];
    old.run(); assert.deepEqual(f.selected, [], kind);
    if (["removed", "replaced", "archived"].includes(kind)) {
      f.nav.back().run(); assert.equal(f.selected[0], f.chats[0]);
    }
  }
});
test("failed selection keeps cursor and offer retryable; history retains at most 100 visits", () => {
  const f = setup(); f.chats.forEach(f.visit);
  const old = f.nav.back(); f.refuse(true); old.run();
  assert.equal(f.nav.back().id, old.id);
  f.refuse(false); old.run();
  while (f.nav.back()) f.nav.back().run();
  assert.equal(f.workspace.active, f.chats[5]);
  assert.equal(f.selected.length, 99);
});
