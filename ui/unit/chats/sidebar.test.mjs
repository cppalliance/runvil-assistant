import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { sidebarRow, markApproval, markUnread, syncSidebarRow } = await loadSource("chats/sidebar.ts");

class Element {
  children = []; attributes = new Map(); classes = new Set(); dataset = {};
  classList = {
    add: name => this.classes.add(name),
    contains: name => this.classes.has(name),
    toggle: (name, value) => value ? this.classes.add(name) : this.classes.delete(name),
  };
  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  hidePopover() {}
  click() { this.onclick?.(); }
}

function fixture(t) {
  const prior = globalThis.document;
  globalThis.document = { createElement: () => new Element() };
  t.after(() => { if (prior === undefined) delete globalThis.document; else globalThis.document = prior; });
  const chat = { button: new Element() };
  chat.button.textContent = "Exact chat title";
  let pinned = false, blocker = "Wait for the request", archives = 0, removals = 0, renames = 0;
  const actions = {
    pinned: () => pinned, togglePin: () => { pinned = !pinned; },
    archived: () => false, archiveReason: () => blocker, toggleArchive: () => archives++,
    unreadReason: () => null, unreadAction: () => undefined, canCopy: () => false,
    rename() {}, renameInline() { renames++; }, remove() { removals++; }, markUnread() {}, copyMarkdown() {}, saveMarkdown() {},
  };
  const row = sidebarRow(chat.button, actions);
  return { chat, row, controls: row.children[1].children, status: row.children[2],
    unblock: () => { blocker = null; }, archives: () => archives, removals: () => removals, renames: () => renames };
}

test("inline rename belongs to the title rather than row action controls", t => {
  const f = fixture(t);
  f.chat.button.ondblclick({ preventDefault() {} });
  assert.equal(f.renames(), 1);
  for (const control of f.controls) assert.equal(control.ondblclick, undefined);
  assert.equal(f.chat.button.textContent, "Exact chat title");
});

test("attention and unread remain independent without changing the exact chat title or menu", t => {
  const f = fixture(t), menu = f.row.children[3];
  markUnread(f.chat.button, true, "Marked unread");
  f.chat.lastOutcome = "Failed";
  syncSidebarRow(f.chat, false);
  assert.equal(f.status.textContent, "Failed");
  assert.equal(f.chat.button.getAttribute("aria-description"), "Failed · Marked unread");
  markApproval(f.chat, "Permission requested · Read");
  syncSidebarRow(f.chat, true);
  assert.equal(f.status.textContent, "Needs approval");
  assert.equal(f.chat.button.getAttribute("aria-description"), "Permission requested · Read · Marked unread");
  markApproval(f.chat, null);
  syncSidebarRow(f.chat, true);
  assert.equal(f.status.hidden, true, "New work supersedes the prior failure");
  f.chat.lastOutcome = "Stopped";
  syncSidebarRow(f.chat, false);
  assert.equal(f.status.hidden, true);
  assert.equal(f.chat.button.getAttribute("aria-description"), "Marked unread");
  assert.equal(f.chat.button.textContent, "Exact chat title");
  assert.equal(f.row.children[3], menu);
});

test("the menu Delete chord uses its own action and ignores repeated, composing, and extra-modifier input", t => {
  const f = fixture(t), menu = f.row.children[3];
  let prevented = 0;
  const press = extra => menu.onkeydown({ key: "Delete", code: "Delete", ctrlKey: true, shiftKey: true,
    getModifierState: () => false, preventDefault() { prevented++; }, ...extra });
  for (const extra of [{ repeat: true }, { isComposing: true }, { altKey: true }, { metaKey: true },
    { shiftKey: false }, { ctrlKey: false }, { getModifierState: () => true }]) press(extra);
  assert.equal(f.removals(), 0);
  assert.equal(prevented, 1, "Held Delete is consumed without activating another confirmation");
  press({});
  assert.equal(f.removals(), 1);
  assert.equal(prevented, 2);
});

test("quick actions refresh pin state and recheck archive authority on activation", t => {
  const f = fixture(t), [pin, , archive] = f.controls;
  assert.equal(pin.ariaLabel, "Pin chat");
  pin.onclick();
  assert.equal(pin.ariaLabel, "Unpin chat");
  assert.equal(pin.getAttribute("aria-pressed"), "true");
  assert.equal(archive.ariaDisabled, "true");
  archive.onclick();
  assert.equal(f.archives(), 0);
  f.unblock();
  archive.onclick();
  assert.equal(f.archives(), 1);
  assert.equal(archive.ariaDisabled, "false");
});
