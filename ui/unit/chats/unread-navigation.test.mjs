import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { nextUnreadCommand } = await loadSource("chats/unread-navigation.ts");

function setup() {
  const chats = ["Oldest", "Middle", "Newest"].map(id => ({
    id, unread: true, button: { textContent: id, classList: { contains: () => chats.find(chat => chat.id === id).unread } },
  }));
  const workspace = { chats, active: chats[2] }, archived = new Set(), selected = [];
  const command = () => nextUnreadCommand(workspace, id => archived.has(id), chat => selected.push(chat.id));
  return { workspace, chats, archived, selected, command };
}

test("next unread follows newest-first order after current, wraps, and skips archived/read/current chats", () => {
  const { workspace, chats, archived, command } = setup();
  assert.equal(command().title, "Open next unread chat: Middle");
  workspace.active = chats[0];
  assert.equal(command().id, "unread:Newest");
  archived.add("Newest");
  assert.equal(command().id, "unread:Middle");
  chats[1].unread = false;
  assert.equal(command(), undefined, "The current chat's deliberate unread mark remains untouched");
  workspace.active = undefined;
  assert.equal(command().id, "unread:Oldest");
  archived.clear();
  assert.equal(command().id, "unread:Newest");
  workspace.active = { id: "not-loaded" };
  assert.equal(command().id, "unread:Newest");
});

test("running, paused, folded and paginated chats use their existing unread marker without inventing another store", () => {
  const { chats, selected, command } = setup();
  chats[1].button.hidden = true;
  chats[1].queue = { paused: true };
  chats[1].button.classList.contains = name => ["unread", "running", "waiting"].includes(name);
  command().run();
  assert.deepEqual(selected, ["Middle"]);
  assert.equal(chats[1].unread, true, "Existing selection remains the sole owner of clearing the marker");
});

test("captured actions never retarget after read, archive, removal, replacement or another selection", () => {
  for (const change of ["read", "archive", "remove", "replace", "selected"]) {
    const { workspace, chats, archived, selected, command } = setup();
    const captured = command(), target = chats[1];
    if (change === "read") target.unread = false;
    if (change === "archive") archived.add(target.id);
    if (change === "remove") chats.splice(1, 1);
    if (change === "replace") chats[1] = { ...target };
    if (change === "selected") workspace.active = target;
    captured.run();
    assert.deepEqual(selected, [], change);
  }
});

test("a newer candidate does not redirect an already captured action; reopening chooses fresh state", () => {
  const { chats, selected, command } = setup();
  chats[1].unread = false;
  const captured = command();
  assert.equal(captured.id, "unread:Oldest");
  chats[1].unread = true;
  assert.equal(command().id, "unread:Middle");
  captured.run();
  assert.deepEqual(selected, ["Oldest"]);
});
