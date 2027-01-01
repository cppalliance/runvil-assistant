import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const fixtures = {
  "./region-focus": "export const regionFocus = () => ({ handleKey: event => { if (event.key !== 'F6' || event.ctrlKey || event.altKey || event.metaKey) return false; event.preventDefault(); globalThis.shortcutFixture.calls.push('regions'); return true; } });",
  "./element": "export const element = id => globalThis.shortcutFixture.element(id);",
  "./menus": "export const desktopMenus = (...args) => { globalThis.shortcutFixture.menu = args[4]; globalThis.shortcutFixture.help = args[2]; };",
  "../chats/chat-search": "export const chatSearch = () => ({ view: {}, returnAction: () => globalThis.shortcutFixture.returnAction });",
  "./command-palette": "export const commandPalette = (_dialog, entries) => { globalThis.shortcutFixture.entries = entries; return {}; };",
  "./search-session": "export const searchSession = () => ({ open: scope => { const state = globalThis.shortcutFixture; state.scopeRequests.push(scope); if (!state.modal || state.searchOwned) state.calls.push(scope === 'actions' ? 'commands' : 'search'); } });",
  "./keyboard-help": "export const keyboardHelp = () => { globalThis.shortcutFixture.helpOwners++; return () => globalThis.shortcutFixture.calls.push('help'); };",
  "./about": "export const aboutDialog = () => { globalThis.shortcutFixture.aboutOwners++; return () => globalThis.shortcutFixture.calls.push('about'); };",
};
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../../src/shell/shortcuts.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "shortcut-boundaries", setup(builder) {
    builder.onResolve({ filter: /^\.\.?\// }, ({ path }) => fixtures[path] ? { path, namespace: "fixture" } : undefined);
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: fixtures[path] }));
  } }],
});
const { desktopShortcuts } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

function fixture(t) {
  const globals = ["shortcutFixture", "document", "window", "Element", "HTMLElement", "HTMLTextAreaElement", "HTMLDialogElement", "HTMLButtonElement", "HTMLInputElement", "HTMLSelectElement"];
  const previous = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const calls = [], elements = new Map(), listeners = [], captures = [];
  class Element { disabled = false; checkVisibility() { return true; } focus() { calls.push("focus"); } closest() { return null; } click() { calls.push("attach"); } }
  class Select extends Element {}
  const state = {
    calls, scopeRequests: [], searchOwned: false, modal: false, popover: false, quote: false, activity: false, find: false, overlay: false, helpOwners: 0, aboutOwners: 0,
    element(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
  };
  const popup = { hidePopover() { state.popover = false; calls.push("hide-menu"); } };
  globalThis.shortcutFixture = state;
  for (const name of ["Element", "HTMLElement", "HTMLTextAreaElement", "HTMLDialogElement", "HTMLButtonElement", "HTMLInputElement"]) globalThis[name] = Element;
  globalThis.HTMLSelectElement = Select;
  globalThis.document = {
    addEventListener(_name, listener) { listeners.push(listener); },
    querySelector(selector) {
      if (selector === ".app-menu:popover-open") return state.popover ? popup : null;
      if (selector === "#add-quote:popover-open") return state.quote ? { hidePopover() { state.quote = false; calls.push("hide-quote"); } } : null;
      if (selector === "dialog[open], :popover-open:not(#add-quote)") return state.modal || state.popover ? {} : null;
      return state.modal || state.popover || state.quote ? {} : null;
    },
    hasFocus: () => true,
  };
  globalThis.window = { addEventListener(_name, listener) { captures.push(listener); } };
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const record = name => () => { calls.push(name); };
  const sidebar = {
    archives: { archived: () => false },
    projectName: () => undefined,
    dismissSidebar: record("dismiss-sidebar"), overlayOpen: () => state.overlay,
    toggleSidebar: record("sidebar"), openFolder: record("folder"), toggleTheme: record("theme"),
    moveInSidebar(previous) { calls.push(previous ? "previous" : "next"); },
    currentActions: {
      archiveReason: () => null, toggleArchive: record("archive"), pinned: () => false, unreadReason: () => null, togglePin: record("pin"), rename: record("rename"),
      markUnread: record("unread"), remove: record("delete"),
    },
  };
  const workspace = { active: {}, chats: [] };
  desktopShortcuts(workspace, sidebar, {
    navigation: { back: () => ({ id: "chat-history:back", title: "Back in chat history", run: record("history-back") }), forward: () => ({ id: "chat-history:forward", title: "Forward in chat history", run: record("history-forward") }) },
    duplicateDraft: () => state.duplicate,
    select: chat => { state.selected = chat; calls.push("select"); }, settings: record("settings"),
    turn: () => ({ stop: record("stop") }),
    approvals: { review: () => ({ run: record("review") }), next: () => state.nextApproval ?? { run: record("next-approval") } },
    find: { open: record("find"), close: record("close-find"), isOpen: () => state.find, move(previous) { calls.push(previous ? "find-previous" : "find-next"); return state.find; } },
    viewer: {
      searchTarget: () => ({}), search: record("files-search"), fullView: record("files-full"),
      reopen: record("files-reopen"), toggle() { calls.push("files"); return true; },
    },
    messages: { goToTurn: () => state.goToTurn, bookmarkedTurns: () => state.bookmarkedTurns,
      move(next) { calls.push(next ? "next-message" : "previous-message"); return true; } },
    copyLastCode: async () => { calls.push("copy-code"); },
    copyLastAnswer: () => state.lastAnswer,
    models: { recent: record("recent-models"), choose: record("model") },
    editor: { attachPaste: () => false, undoQueuedEdit: () => false },
    activity: { toggle: record("activity"), isOpen: () => state.activity },
    fullscreen: { available: true, toggle: record("fullscreen"), handleKey: () => false },
    zoom: { canIncrease: true, canDecrease: true, reset: record("zoom-reset"),
      step: direction => calls.push(direction > 0 ? "zoom-in" : "zoom-out"), handleKey(event) {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.key !== "=") return false;
      event.preventDefault(); calls.push("zoom"); return true;
    } },
  });
  let now = 1000;
  function key(code, overrides = {}) {
    const event = {
      key: code.startsWith("Key") ? code.slice(3).toLowerCase() : code, code,
      ctrlKey: true, metaKey: false, altKey: false, shiftKey: false,
      repeat: false, isComposing: false, defaultPrevented: false, target: null,
      timeStamp: now += 1000, getModifierState: () => false,
      preventDefault() { this.defaultPrevented = true; }, ...overrides,
    };
    for (const listener of [...captures, ...listeners]) listener(event);
    return event;
  }
  return { state, calls, key, workspace, sidebar };
}

test("Mark unread shortcut delegates a fixed operation even when a result or reminder is already unread", t => {
  const { key, calls, sidebar } = fixture(t);
  for (const attention of ["result", "reminder", "unavailable", "pending"]) {
    sidebar.currentActions.markUnread = () => calls.push(attention);
    key("KeyU", { shiftKey: true });
    assert.equal(calls.at(-1), attention);
  }
  const before = calls.length;
  key("KeyU", { shiftKey: true, repeat: true }); assert.equal(calls.length, before);
});

test("palette unread navigation uses the named existing chat and removes stale candidate identities", t => {
  const { state, calls, workspace, sidebar } = fixture(t);
  const a = { id: "a", button: { textContent: "Older reply", classList: { contains: () => true } } };
  const b = { id: "b", button: { textContent: "Newer reply", classList: { contains: () => true } } };
  const unread = () => state.entries().find(entry => entry.id.startsWith("unread:"));
  assert.equal(unread(), undefined);
  workspace.chats.push(a, b);
  let archived = false;
  sidebar.archives.archived = id => archived && id === "b";
  const captured = unread();
  assert.equal(captured.title, "Open next unread chat: Newer reply");
  archived = true;
  assert.equal(state.entries().find(entry => entry.id === captured.id), undefined);
  captured.run();
  assert.deepEqual(calls, []);
  unread().run();
  assert.equal(state.selected, a);
  assert.deepEqual(calls, ["select"]);
});

test("advertised desktop gestures reach existing actions and discrete commands ignore repeats", t => {
  const { calls, key } = fixture(t);
  const gestures = [
    ["KeyN", {}, ["select"]], ["KeyF", {}, ["dismiss-sidebar", "find"]],
    ["KeyK", {}, ["search"]], ["KeyP", {}, ["files-search"]], ["KeyO", {}, ["folder"]],
    ["KeyB", {}, ["sidebar"]], ["Comma", {}, ["settings"]],
    ["KeyS", { shiftKey: true }, ["sidebar"]], ["KeyP", { shiftKey: true }, ["commands"]],
    ["KeyF", { shiftKey: true }, ["files-full"]], ["KeyT", { shiftKey: true }, ["files-reopen"]],
    ["KeyM", { shiftKey: true }, ["model"]], ["Semicolon", { shiftKey: true }, ["copy-code"]],
    ["KeyU", { shiftKey: true }, ["unread"]], ["Delete", { shiftKey: true }, ["delete"]],
    ["KeyR", { altKey: true }, ["rename"]], ["KeyP", { altKey: true }, ["pin"]],
    ["KeyA", { altKey: true }, ["review"]],
    ["KeyA", { altKey: true, shiftKey: true }, ["next-approval"]],
    ["KeyU", { altKey: true }, ["activity"]], ["KeyB", { altKey: true }, ["files"]],
    ["KeyM", { ctrlKey: false, altKey: true }, ["recent-models"]],
  ];
  for (const [code, modifiers, expected] of gestures) {
    calls.length = 0; key(code, modifiers);
    assert.deepEqual(calls, expected, code + JSON.stringify(modifiers));
    calls.length = 0; key(code, { ...modifiers, repeat: true });
    assert.deepEqual(calls, [], "held " + code);
  }
  key("ArrowLeft", { altKey: true, repeat: true });
  key("ArrowRight", { altKey: true, repeat: true });
  assert.deepEqual(calls, ["previous", "next"]);
});

test("approval shortcuts preserve modal, composition and modifier guards; palette keeps the captured action", t => {
  const { state, calls, key } = fixture(t);
  for (const overrides of [
    { isComposing: true }, { getModifierState: () => true }, { metaKey: true }, { defaultPrevented: true },
  ]) {
    key("KeyA", { altKey: true, shiftKey: true, ...overrides });
  }
  for (const property of ["modal", "popover"]) {
    state[property] = true;
    key("KeyA", { altKey: true, shiftKey: true });
    state[property] = false;
  }
  assert.deepEqual(calls, []);
  const original = { id: "review-one", title: "Next approval: One", run: () => calls.push("one") };
  state.nextApproval = original;
  const entry = state.entries().find(command => command.id === "next-approval:review-one");
  assert.equal(entry.title, original.title);
  assert.equal(entry.keys, "Ctrl+Alt+Shift+A");
  state.nextApproval = { id: "review-two", title: "Next approval: Two", run: () => calls.push("two") };
  entry.run();
  assert.deepEqual(calls, ["one"]);
  assert.equal(state.entries().some(command => command.id === entry.id), false);
});

test("palette window actions share native availability and one help owner with menus", t => {
  const { state, calls } = fixture(t);
  const entry = title => state.entries().find(command => command.title === title);
  for (const title of ["Zoom in", "Zoom out", "Reset zoom", "Toggle full screen", "Toggle sidebar", "Toggle theme", "Keyboard Shortcuts"]) {
    entry(title).run();
  }
  assert.deepEqual(calls, ["zoom-in", "zoom-out", "zoom-reset", "fullscreen", "sidebar", "theme", "help"]);
  assert.equal(state.helpOwners, 1);
  assert.equal(entry("Keyboard Shortcuts").run, state.help);
  state.menu.zoom.canIncrease = false;
  state.menu.zoom.canDecrease = false;
  state.menu.fullscreen.available = false;
  for (const title of ["Zoom in", "Zoom out", "Toggle full screen"]) assert.equal(entry(title).run, undefined);
  entry("Reset zoom").run(); assert.equal(calls.at(-1), "zoom-reset");
  state.menu.zoom.canIncrease = true; state.menu.fullscreen.available = true;
  assert.equal(typeof entry("Zoom in").run, "function");
  assert.equal(typeof entry("Toggle full screen").run, "function");
});

test("menus receive one About owner without changing the caller's actions", t => {
  const { state, calls } = fixture(t);
  assert.equal(state.aboutOwners, 1);
  state.menu.about(); state.menu.about();
  assert.deepEqual(calls, ["about", "about"]);
});

test("palette Return delegates the available search origin and disappears when unavailable", t => {
  const { state, calls } = fixture(t);
  const back = () => state.entries().find(command => command.id === "search-return");
  assert.equal(back().run, undefined);
  state.returnAction = { title: "Earlier draft", run: () => calls.push("return-origin") };
  assert.equal(back().title, "Return to search origin: Earlier draft");
  back().run(); assert.deepEqual(calls, ["return-origin"]);
  state.returnAction = undefined; assert.equal(back().run, undefined);
});

test("palette copy captures answer identity, delegates its guarded action and omits unavailable answers", t => {
  const { state, calls } = fixture(t);
  const entry = () => state.entries().find(command => command.title === "Copy last completed answer");
  assert.equal(entry(), undefined);
  state.lastAnswer = { id: "first", run: async () => { calls.push("first-answer"); } };
  const first = entry(); first.run();
  assert.deepEqual(calls, ["first-answer"]);
  assert.equal(entry().id, first.id);
  state.lastAnswer = { id: "second", run: async () => { calls.push("second-answer"); } };
  assert.notEqual(entry().id, first.id);
  entry().run(); assert.deepEqual(calls, ["first-answer", "second-answer"]);
  state.lastAnswer = undefined; assert.equal(entry(), undefined);
});

test("palette and File share the exact duplicate action for an unnamed never-started draft", t => {
  const { state, calls, workspace } = fixture(t);
  workspace.active = { id: "draft", title: null, hasTurns: false };
  const entry = () => state.entries().find(command => command.title === "Duplicate unsent draft");
  assert.equal(entry(), undefined);
  state.duplicate = { id: "offer-a", run: () => calls.push("duplicate-a") };
  const original = entry();
  assert.equal(original.keys, undefined);
  assert.equal(original.run, state.menu.duplicateDraft().run);
  original.run(); assert.deepEqual(calls, ["duplicate-a"]);
  state.duplicate = { id: "offer-b", run: () => calls.push("duplicate-b") };
  assert.equal(state.entries().find(command => command.id === original.id), undefined);
  state.duplicate = undefined; assert.equal(entry(), undefined);
});

test("nested handling, composition, AltGraph and mixed primary modifiers own their events", t => {
  const { calls, key } = fixture(t);
  for (const modifiers of [{ defaultPrevented: true }, { isComposing: true }, { getModifierState: () => true }, { metaKey: true }]) {
    for (const code of ["KeyN", "KeyP", "KeyR", "KeyU", "Equal"]) {
      key(code, { ...modifiers, altKey: code === "KeyR" || code === "KeyU", key: code === "Equal" ? "=" : code });
    }
  }
  assert.deepEqual(calls, []);
});

test("dialogs keep app commands local while zoom and Activity retain their explicit scope", t => {
  const { state, calls, key } = fixture(t);
  state.modal = true;
  key("KeyN"); key("KeyF"); key("KeyU", { altKey: true });
  assert.deepEqual(calls, []);
  key("Equal", { key: "=" });
  assert.deepEqual(calls, ["zoom"]);
  calls.length = 0;
  key("Equal", { key: "=", defaultPrevented: true });
  assert.deepEqual(calls, []);
  state.activity = true;
  key("KeyU", { altKey: true });
  assert.deepEqual(calls, ["activity"]);
  state.modal = false; state.popover = true; calls.length = 0;
  key("KeyN"); key("Equal", { key: "=" });
  assert.deepEqual(calls, ["zoom", "hide-menu"]);
});

test("only plain Find can pass the passive quote toolbar and other surfaces keep ownership", t => {
  const { state, calls, key } = fixture(t);
  for (const modifiers of [{}, { ctrlKey: false, metaKey: true }]) {
    state.quote = true; calls.length = 0; key("KeyF", modifiers);
    assert.deepEqual(calls, ["dismiss-sidebar", "hide-quote", "find"]);
  }
  for (const modifiers of [{ shiftKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }]) {
    state.quote = true; calls.length = 0; key("KeyF", modifiers); assert.deepEqual(calls, []);
  }
  for (const owner of ["modal", "popover"]) {
    state[owner] = true; state.quote = true; calls.length = 0; key("KeyF"); assert.deepEqual(calls, []);
    state[owner] = false;
  }
});

test("modified Escape leaves find/sidebar/turn intact and plain Escape chooses the current surface", t => {
  const { state, calls, key } = fixture(t);
  for (const field of ["find", "overlay"]) {
    state[field] = true;
    for (const modifier of ["ctrlKey", "altKey", "shiftKey", "metaKey"]) key("Escape", { ctrlKey: false, [modifier]: true });
    assert.deepEqual(calls, []);
    key("Escape", { ctrlKey: false });
    assert.deepEqual(calls, field === "find" ? ["close-find"] : ["dismiss-sidebar", "focus"]);
    calls.length = 0; state[field] = false;
  }
  key("Escape", { ctrlKey: false });
  assert.deepEqual(calls, ["stop"]);
});

test("Go to turn shares eligibility with the menu and qualifies palette offers by chat", t => {
  const { state, calls } = fixture(t);
  assert.equal(state.menu.goToTurn(), undefined);
  assert.equal(state.entries().find(entry => entry.title === "Go to turn…").run, undefined);
  state.goToTurn = { id: "chat-a", run: () => calls.push("a") };
  const original = state.entries().find(entry => entry.title === "Go to turn…");
  assert.equal(original.id, "go-to-turn:chat-a"); assert.equal(original.keys, undefined);
  assert.equal(state.menu.goToTurn(), state.goToTurn);
  state.goToTurn = { id: "chat-b", run: () => calls.push("b") };
  assert.equal(state.entries().find(entry => entry.id === original.id), undefined);
  state.entries().find(entry => entry.title === "Go to turn…").run();
  assert.deepEqual(calls, ["b"]);
});

test("Bookmarked turns shares menu and palette availability with exact chat identities", t => {
  const { state, calls } = fixture(t);
  assert.equal(state.menu.bookmarkedTurns(), undefined);
  assert.equal(state.entries().find(entry => entry.title === "Bookmarked turns…").run, undefined);
  state.bookmarkedTurns = { id: "chat-a", run: () => calls.push("a") };
  const original = state.entries().find(entry => entry.title === "Bookmarked turns…");
  assert.equal(original.id, "bookmarked-turns:chat-a"); assert.equal(original.keys, undefined);
  assert.equal(state.menu.bookmarkedTurns(), state.bookmarkedTurns);
  state.bookmarkedTurns = { id: "chat-b", run: () => calls.push("b") };
  assert.equal(state.entries().find(entry => entry.id === original.id), undefined);
  state.entries().find(entry => entry.title === "Bookmarked turns…").run(); assert.deepEqual(calls, ["b"]);
});

test("disabled controls and menu entries share action availability", t => {
  const { state, calls, key } = fixture(t);
  state.element("choose").disabled = true;
  state.element("add-project").disabled = true;
  assert.equal(key("KeyO").defaultPrevented, true);
  assert.equal(key("KeyM", { shiftKey: true }).defaultPrevented, true);
  assert.deepEqual(calls, []);
  assert.equal(state.menu.canOpenFolder(), false);
  state.element("add-project").disabled = false;
  assert.equal(state.menu.canOpenFolder(), true);
  state.menu.files(); state.menu.fullView(); state.menu.activity();
  assert.deepEqual(calls, ["files", "files-full", "activity"]);
});


test("new palette chat actions retain exact chat identity and reuse existing guarded actions", t => {
  const { state, calls, workspace, sidebar } = fixture(t);
  const chat = { id: "original", button: { classList: { contains: () => false } } };
  workspace.chats = [chat]; workspace.active = chat;
  const rename = state.entries().find(entry => entry.id === "rename:original");
  assert.equal(rename.group, "Chat"); rename.run(); assert.deepEqual(calls, ["rename"]);
  workspace.active = { id: "replacement" }; rename.run(); assert.deepEqual(calls, ["rename"]);
  assert.equal(state.entries().some(entry => entry.id === rename.id), false);
  sidebar.currentActions.unreadReason = () => "Busy";
  assert.equal(state.entries().find(entry => entry.id.startsWith("mark-unread:")).run, undefined);
  assert.equal(state.entries().find(entry => entry.id === "recent-models").group, "Configure");
});


test("prompt recall palette offers and callbacks share exact chat and composer availability", t => {
  const { state, calls, workspace } = fixture(t);
  const chat = { id: "recall", button: { classList: { contains: () => false } } };
  workspace.chats = [chat]; workspace.active = chat;
  const prompt = state.element("prompt"), opener = state.element("recall-prompt");
  opener.click = () => { calls.push("recall"); };
  const entry = () => state.entries().find(item => item.id === "prompt-recall:recall");
  const offered = entry(); assert.equal(offered.group, "Chat"); offered.run();
  assert.deepEqual(calls, ["recall"]);
  for (const block of [
    () => { opener.disabled = true; },
    () => { prompt.checkVisibility = () => false; },
    () => { prompt.closest = () => prompt; },
    () => { workspace.chats = []; },
  ]) {
    block(); assert.equal(entry().run, undefined); offered.run();
    assert.deepEqual(calls, ["recall"]);
    opener.disabled = false; prompt.checkVisibility = () => true; prompt.closest = () => null; workspace.chats = [chat];
  }
  workspace.active = { id: "other" }; offered.run();
  assert.equal(entry(), undefined); assert.deepEqual(calls, ["recall"]);
});

test("Find gestures consume closed/empty searches, repeat, and preserve feature/default modifier guards", t => {
  const { key, calls, state } = fixture(t);
  for (const open of [false, true]) {
    state.find = open;
    for (const [code, modifiers, expected] of [
      ["KeyG", {}, "find-next"], ["KeyG", { shiftKey: true }, "find-previous"],
      ["KeyG", { ctrlKey: false, metaKey: true, repeat: true }, "find-next"],
      ["F3", { ctrlKey: false }, "find-next"], ["F3", { ctrlKey: false, shiftKey: true, repeat: true }, "find-previous"],
    ]) {
      assert.equal(key(code, modifiers).defaultPrevented, true); assert.equal(calls.at(-1), expected);
    }
  }
  for (const modifiers of [{ altKey: true }, { isComposing: true }, { defaultPrevented: true }, { metaKey: true }, { getModifierState: () => true }]) {
    const before = calls.length; key("KeyG", modifiers); assert.equal(calls.length, before);
  }
  state.modal = true; const before = calls.length; key("KeyG"); assert.equal(calls.length, before);
  state.modal = false; state.popover = true; key("F3", { ctrlKey: false }); assert.equal(calls.length, before);
});

test("Attach preserves unrelated native editors and respects composer enabled state and repeats", t => {
  const { key, calls, state } = fixture(t);
  const prompt = state.element("prompt"), other = state.element("other");
  other.closest = () => other;
  assert.equal(key("KeyU", { target: other }).defaultPrevented, false); assert.deepEqual(calls, []);
  key("KeyU", { target: prompt }); assert.deepEqual(calls, ["attach"]);
  key("KeyU", { target: prompt, repeat: true }); assert.deepEqual(calls, ["attach"]);
  state.element("attach").disabled = true; key("KeyU", { target: prompt }); assert.deepEqual(calls, ["attach"]);
  state.element("attach").disabled = false; key("KeyU", { target: null }); assert.deepEqual(calls, ["attach", "attach"]);
});

test("Archive and model gestures accept Meta, guard exact active owner and run discrete actions once", t => {
  const { key, calls, state, sidebar, workspace } = fixture(t);
  key("KeyM", { ctrlKey: false, metaKey: true, shiftKey: true }); assert.deepEqual(calls, ["model"]);
  key("KeyM", { ctrlKey: false, metaKey: true, shiftKey: true, repeat: true }); assert.deepEqual(calls, ["model"]);
  sidebar.currentActions.archiveReason = () => "Reconnect";
  key("KeyA", { shiftKey: true }); assert.deepEqual(calls, ["model"]);
  sidebar.currentActions.archiveReason = () => null;
  key("KeyA", { ctrlKey: false, metaKey: true, shiftKey: true }); assert.deepEqual(calls, ["model", "archive"]);
  key("KeyA", { shiftKey: true, repeat: true }); assert.deepEqual(calls, ["model", "archive"]);
  workspace.active = undefined; key("KeyA", { shiftKey: true }); assert.deepEqual(calls, ["model", "archive"]);
  state.element("choose").disabled = true; key("KeyM", { shiftKey: true }); assert.deepEqual(calls, ["model", "archive"]);
});

test("scope shortcuts reach the owner inside search, while repeats, composition and unrelated dialogs stay inert", t => {
  const { state, key, calls } = fixture(t);
  state.modal = true;
  state.searchOwned = true;
  key("KeyP", { shiftKey: true }); key("KeyK");
  assert.deepEqual(state.scopeRequests, ["actions", "chats"]);
  assert.deepEqual(calls, ["commands", "search"]);
  key("KeyK", { repeat: true }); key("KeyP", { shiftKey: true, isComposing: true });
  assert.deepEqual(state.scopeRequests, ["actions", "chats"]);
  state.searchOwned = false;
  key("KeyK"); key("KeyP", { shiftKey: true });
  assert.deepEqual(calls, ["commands", "search"]);
  const before = calls.length;
  key("KeyP");
  assert.equal(calls.length, before, "Ctrl+P remains blocked by an open dialog");
  state.modal = false;
  key("KeyP");
  assert.equal(calls.at(-1), "files-search");
});

test("F6 routes to its owner before modal early return without invoking other commands", t => {
  const { state, calls, key } = fixture(t);
  state.modal = true;
  assert.equal(key("F6", { ctrlKey: false }).defaultPrevented, true);
  assert.deepEqual(calls, ["regions"]);
  assert.equal(key("F6", { ctrlKey: false, isComposing: true }).defaultPrevented, false);
  assert.equal(key("F6", { ctrlKey: true }).defaultPrevented, false);
  assert.deepEqual(calls, ["regions"]);
});


test("chat visit shortcuts consume held keys and keep sidebar-order navigation separate", t => {
  const { key, calls } = fixture(t);
  assert.ok(key("ArrowLeft", { ctrlKey: false, altKey: true }).defaultPrevented);
  assert.equal(calls.at(-1), "history-back");
  const count = calls.length;
  key("ArrowLeft", { ctrlKey: false, altKey: true, repeat: true });
  key("ArrowRight", { ctrlKey: false, altKey: true, isComposing: true });
  assert.equal(calls.length, count);
  key("ArrowRight", { ctrlKey: false, altKey: true }); assert.equal(calls.at(-1), "history-forward");
  key("ArrowLeft", { altKey: true }); assert.equal(calls.at(-1), "previous");
});
