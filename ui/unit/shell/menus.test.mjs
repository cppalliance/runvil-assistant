import { toastSpy } from "./toast-spy.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";
const { desktopMenus } = await loadSource("shell/menus.ts");
const { chatMenu, projectMenu } = await loadSource("chats/sidebar.ts");

class Control {
  children = []; attributes = new Map(); dataset = {}; style = { setProperty() {} };
  isConnected = true; hidden = false; disabled = false; inert = false; open = false; offsetWidth = 256;
  append(...items) { this.children.push(...items); }
  after(item) { this.next = item; }
  replaceChildren(...items) { this.children = items; }
  setAttribute(key, value) { this.attributes.set(key, value); }
  getAttribute(key) { return this.attributes.get(key); }
  addEventListener() {}
  getBoundingClientRect() { return { left: 8, bottom: 32 }; }
  checkVisibility() { return !this.hidden; }
  closest() { return this.inert || this.disabled ? this : null; }
  focus() { if (!this.disabled) document.activeElement = this; }
  click() { if (!this.disabled) this.onclick?.({ detail: 0 }); }
  contains(item) { return this.children.includes(item); }
  matches() { return this.open; }
  showPopover() { this.open = true; this.ontoggle?.(); }
  hidePopover() { this.onbeforetoggle?.({ newState: "closed" }); this.open = false; this.ontoggle?.(); }
  querySelectorAll(selector) { return this.children.filter(item => selector === "button" || !item.disabled); }
}

test("chat and project menus invoke the action captured when their visible label was resolved", t => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new Control() };
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const calls = []; let revision = "old", blocked = false;
  const noop = () => {};
  const menu = chatMenu(new Control(), {
    rename: noop, pinned: () => false, togglePin: noop, canCopy: () => false, copyMarkdown: noop, saveMarkdown: noop,
    unreadAction: () => { const captured = revision; return { label: "Mark as read", run: () => calls.push(captured) }; },
    unreadReason: () => blocked ? "Saving" : null, archived: () => false, archiveReason: () => null, toggleArchive: noop, remove: noop,
  });
  menu.onbeforetoggle({ newState: "open" }); revision = "new";
  const read = menu.children.find(item => item.textContent === "Mark as read");
  read.click(); assert.deepEqual(calls, ["old"]);
  blocked = true; read.click(); assert.deepEqual(calls, ["old"]);
  const project = projectMenu(new Control(), { rename: () => calls.push("rename captured project"), pin: { pinned: () => false, toggle: noop }, remove: noop,
    unread: () => { const captured = revision; return { count: 1, run: () => calls.push(captured) }; },
  });
  project.onbeforetoggle({ newState: "open" }); revision = "newer";
  project.children.find(item => item.textContent === "Mark all as read").click();
  assert.deepEqual(calls, ["old", "new"]);
  project.children.find(item => item.textContent === "Rename project").click();
  assert.deepEqual(calls, ["old", "new", "rename captured project"]);
});
function key(name, options = {}) {
  return { key: name, defaultPrevented: false, getModifierState: () => false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {},
    stopImmediatePropagation() { this.stopped = true; }, ...options };
}
function fixture(t) {
  const host = new Control(), editor = new Control(), origin = new Control(), calls = [], listeners = [];
  let folderAvailable = true, changed, duplicate, goToTurn, bookmarkedTurns;
  const zoom = { percent: 100, canIncrease: true, canDecrease: true,
    step: value => calls.push(value), reset() {}, onChange(callback) { changed = callback; } };
  globalThis.HTMLElement = Control; globalThis.innerWidth = 1000;
  globalThis.document = { activeElement: origin, documentElement: { dataset: {} },
    createElement: () => new Control(), querySelector: () => null,
    addEventListener(type, run, capture) { listeners.push({ type, run, capture }); } };
  t.after(() => { delete globalThis.document; delete globalThis.HTMLElement; delete globalThis.innerWidth; });
  const noop = () => {};
  desktopMenus(host, editor, () => calls.push("help"), toastSpy().toasts, {
    duplicateDraft: () => duplicate,
    goToTurn: () => goToTurn,
    bookmarkedTurns: () => bookmarkedTurns,
    chatId: () => "chat", attachPaste: () => false, undoQueuedEdit: () => false,
    canOpenFolder: () => folderAvailable, openFolder: () => calls.push("folder"),
    settings: () => calls.push({ focus: document.activeElement, open: host.next.open }),
    about: () => calls.push({ about: true, focus: document.activeElement, open: host.next.open }),
    toggleTheme: () => calls.push("theme"), create: noop, search: noop, searchFiles: noop,
    find: noop, sidebar: noop, files: noop, fullView: noop, activity: noop, commands: noop, zoom,
    fullscreen: { active: false, available: true, toggle: noop, onChange: noop },
  });
  return { popup: host.next, editor, origin, zoom, calls,
    heading: label => host.children.find(item => item.textContent === label),
    open: label => host.children.find(item => item.textContent === label).click(),
    item: label => host.next.children.find(item => item.getAttribute("aria-label") === label),
    folder: value => { folderAvailable = value; }, changed: () => changed(),
    duplicate: value => { duplicate = value; },
    goToTurn: value => { goToTurn = value; },
    bookmarkedTurns: value => { bookmarkedTurns = value; },
    capture(event, type = "keydown") { for (const listener of listeners.filter(item => item.capture && item.type === type)) listener.run(event); },
    key(event) { for (const listener of listeners.filter(item => !item.capture && item.type === "keydown")) listener.run(event); } };
}

test("File offers an unnamed draft action without shortcut and rejects a stale exact-source item", t => {
  const f = fixture(t);
  f.duplicate({ id: "source-a", run: () => f.calls.push("a") });
  f.open("File"); const original = f.item("Duplicate unsent draft");
  assert.equal(original.disabled, false); assert.equal(original.children.length, 0);
  f.duplicate({ id: "source-b", run: () => f.calls.push("b") }); original.click();
  assert.deepEqual(f.calls, []);
  f.open("File"); f.item("Duplicate unsent draft").click(); assert.deepEqual(f.calls, ["b"]);
  f.duplicate(undefined); f.open("File"); assert.equal(f.item("Duplicate unsent draft").disabled, true);
});

test("Go to turn refuses a visible entry whose current chat changed before activation", t => {
  const f = fixture(t);
  f.goToTurn({ id: "chat-a", run: () => f.calls.push("a") });
  f.open("View"); const original = f.item("Go to turn…");
  assert.equal(original.disabled, false); assert.equal(original.children.length, 0);
  f.goToTurn({ id: "chat-b", run: () => f.calls.push("b") }); original.click();
  assert.deepEqual(f.calls, []);
  f.open("View"); f.item("Go to turn…").click(); assert.deepEqual(f.calls, ["b"]);
  f.goToTurn(undefined); f.open("View"); assert.equal(f.item("Go to turn…").disabled, true);
});

test("Bookmarked turns remains available for an empty loaded chat and refuses a stale chat entry", t => {
  const f = fixture(t); f.open("View"); assert.equal(f.item("Bookmarked turns…").disabled, true); f.popup.hidePopover();
  f.bookmarkedTurns({ id: "chat-a", run: () => f.calls.push("a") }); f.open("View");
  const original = f.item("Bookmarked turns…"); assert.equal(original.disabled, false);
  f.bookmarkedTurns({ id: "chat-b", run: () => f.calls.push("b") }); original.click();
  assert.deepEqual(f.calls, []); f.open("View"); f.item("Bookmarked turns…").click();
  assert.deepEqual(f.calls, ["b"]);
});

test("dispatch checks fresh availability and stable identity while zoom changes", t => {
  const f = fixture(t);
  f.open("File"); const folder = f.item("Open Folder…"); f.folder(false); folder.click();
  assert.deepEqual(f.calls, []);
  f.open("File"); assert.equal(f.item("Open Folder…").disabled, true);
  f.open("View"); f.item("Light theme").focus();
  document.documentElement.dataset.theme = "light"; f.changed();
  assert.equal(document.activeElement, f.item("Dark theme"));
  f.item("Dark theme").click(); assert.deepEqual(f.calls, ["theme"]);
  f.open("View"); const zoom = f.item("Zoom in");
  assert.equal(zoom.children[0].textContent, "Ctrl+=");
  f.zoom.canIncrease = false; zoom.click(); assert.deepEqual(f.calls, ["theme"]);
});

test("Help menu and Ctrl slash share the supplied help opener", t => {
  const f = fixture(t);
  f.open("Help"); f.item("Keyboard Shortcuts").click();
  assert.equal(document.activeElement, f.origin);
  assert.equal(f.popup.open, false);
  f.key(key("/", { code: "Slash", ctrlKey: true }));
  assert.deepEqual(f.calls, ["help", "help"]);
});

test("Help About dismisses the menu and restores its origin before opening the dialog", t => {
  const f = fixture(t);
  f.open("Help"); f.item("About Runvil Assistant").click();
  assert.deepEqual(f.calls, [{ about: true, focus: f.origin, open: false }]);
});

test("dispatch restores origin before a modal owner and held Enter cannot reach that owner", t => {
  const f = fixture(t); f.open("File"); f.item("Settings…").focus();
  f.popup.onkeydown(key("Enter"));
  assert.deepEqual(f.calls, [{ focus: f.origin, open: false }]);
  const repeat = key("Enter", { repeat: true }); f.capture(repeat);
  assert.equal(repeat.defaultPrevented, true); assert.equal(repeat.stopped, true);
  assert.equal(f.calls.length, 1);
  f.capture(key("Enter"), "keyup"); const next = key("Enter"); f.capture(next);
  assert.equal(next.defaultPrevented, false);
});

test("external close restores only menu-owned focus and falls back when origin is inert", t => {
  const f = fixture(t); f.open("View"); f.popup.hidePopover();
  assert.equal(document.activeElement, f.origin);
  f.open("View"); const outside = new Control(); outside.focus(); f.popup.hidePopover();
  assert.equal(document.activeElement, outside);
  f.origin.focus(); f.open("View"); f.origin.inert = true;
  f.popup.onkeydown(key("Escape")); assert.equal(document.activeElement, f.editor);
});


test("a second heading click stays closed when native light dismissal precedes click", t => {
  const f = fixture(t);
  f.open("View");
  const heading = f.heading("View");
  heading.onpointerdown(key("pointerdown"));
  f.popup.hidePopover();
  heading.onclick({ detail: 1 });
  assert.equal(f.popup.open, false);
  assert.equal(document.activeElement, f.origin);
  heading.onpointerdown(key("pointerdown"));
  heading.onclick({ detail: 1 });
  assert.equal(f.popup.open, true);
  heading.onpointerdown(key("pointerdown"));
  f.popup.hidePopover();
  heading.click(); // Keyboard activation must not inherit an abandoned pointer gesture.
  assert.equal(f.popup.open, true);
});
