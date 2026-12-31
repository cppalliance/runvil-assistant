import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { chatSettings } = await loadSource("chats/chat-settings.ts");
const { draftStorage, draftSnapshot } = await loadSource("chats/draft-storage.ts", { "./element": "./plain-composer.mjs" });
const appearance = { theme: "dark", sendKey: "enter", hidePinned: false, hideProjects: false, pinnedProjects: [] };
const draft = (id, text = "Original first prompt") => ({ id, text, title: null, pinned: false, chatInstructions: null, project: null, model: "model", effort: null, plugins: null });

test("unseen and archived settings survive saves before history, then loaded changes replace only their own entry", () => {
  const chats = [], settings = chatSettings(() => chats);
  const entries = [{ id: "older", title: "Saved title", pinned: true, chatInstructions: null }, { id: "archived", title: "Parked title", pinned: true, chatInstructions: null }];
  settings.restore(entries);
  assert.deepEqual(settings.snapshot(), entries);
  const before = draft("older");
  const restored = settings.apply(before);
  assert.deepEqual(restored, { ...before, title: "Saved title", pinned: true });
  assert.deepEqual(before, draft("older"), "Applying presentation must not rewrite the journal's first prompt");
  const loaded = { ...restored, hasTurns: true };
  chats.push(loaded);
  loaded.title = "Renamed locally";
  loaded.pinned = false;
  assert.deepEqual(settings.snapshot(), [{ id: "older", title: "Renamed locally", pinned: false, chatInstructions: null }, entries[1]]);
  loaded.title = null;
  assert.deepEqual(settings.snapshot(), [entries[1]], "Default presentation does not need a saved record");
  settings.forget("archived");
  assert.deepEqual(settings.snapshot(), [], "Confirmed deletion must not resurrect an unseen archived setting");
  assert.equal(settings.apply(draft("archived")).title, null);
});

test("sending a renamed draft transfers only presentation fields, including an attempted failed turn", () => {
  const chat = { ...draft("one", "Private unsent text"), title: "My label", pinned: true, hasTurns: false,
    quotes: ["Private quote"], selection: { files: ["Private file"] }, queue: { messages: ["Private queue"] } };
  const chats = [chat], settings = chatSettings(() => chats);
  const workspace = { chats, active: chat };
  let snapshot = draftSnapshot(workspace, appearance, settings.snapshot(), [], []);
  assert.equal(snapshot.items[0].title, "My label");
  assert.deepEqual(snapshot.chatSettings, []);
  chat.hasTurns = true;
  snapshot = draftSnapshot(workspace, appearance, settings.snapshot(), [], []);
  assert.deepEqual(snapshot.items, []);
  assert.deepEqual(snapshot.chatSettings, [{ id: "one", title: "My label", pinned: true, chatInstructions: null }]);
  assert.doesNotMatch(JSON.stringify(snapshot), /Private/);
  chat.pinned = false;
  chat.title = null;
  assert.deepEqual(settings.snapshot(), []);
});

test("Ready metadata precedes the first automatic Remember and reconnect preserves same-window edits", t => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: class {} });
  t.after(() => { if (before) Object.defineProperty(globalThis, "HTMLElement", before); else delete globalThis.HTMLElement; });
  const workspace = { chats: [], active: undefined, project: null, online: true };
  const settings = chatSettings(() => workspace.chats), commands = [];
  let restores = 0;
  const list = {
    appearance: () => appearance, chatSettings: settings.snapshot, hasProject: () => false,
    restore(value) { restores++; settings.restore(value.chatSettings); },
  };
  const storage = draftStorage(workspace, list, command => { commands.push(command); return true; }, () => {}, { snapshot: () => [], warning: () => "" }, { snapshot: () => ({ kind: "saveable", queues: [] }) });
  const entries = [{ id: "unseen", title: "Title before history", pinned: true, chatInstructions: null }];
  const ready = { items: [], selected: null, appearance, chatSettings: entries, idleDrafts: [], queuedDrafts: [] };
  storage.restore(ready, false);
  assert.equal(commands.length, 1);
  assert.deepEqual(commands[0], { kind: "remember", drafts: ready });
  assert.deepEqual(workspace.chats, [], "Presentation metadata alone cannot create a chat or historical turn");
  const loaded = { ...settings.apply(draft("unseen")), hasTurns: true };
  workspace.chats.push(loaded);
  workspace.online = false;
  loaded.title = "Edited while offline";
  loaded.pinned = false;
  storage.remember();
  assert.equal(commands.length, 1);
  workspace.online = true;
  storage.restore(ready, true);
  assert.equal(restores, 1, "Later Ready must retain existing local choices under the editor restore policy");
  assert.deepEqual(commands.at(-1).drafts.chatSettings, [{ id: "unseen", title: "Edited while offline", pinned: false, chatInstructions: null }]);
  assert.match(storage.status(), /not saved/);
  storage.remember();
  assert.deepEqual(commands.at(-1), commands.at(-2), "Explicit save retry resends the same inert settings");
  storage.report(false);
  assert.equal(storage.status(), "");
});
