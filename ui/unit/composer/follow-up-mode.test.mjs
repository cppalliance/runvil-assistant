import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { draftSteerReason, alternateFollowUpKey, submitKey } = await loadSource("composer/composer-actions.ts");
const { FollowUps } = await loadSource("composer/follow-ups.ts");
const { followUpMode } = await loadSource("composer/follow-up-mode.ts");
const message = () => ({ prompt: "Correction", files: [], quotes: [], plugins: null });

test("window-local follow-up choice never changes drafts and presents Steer blockers only for Steer", t => {
  class Node {
    children = []; attrs = {}; value = "queue";
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(key, value) { this.attrs[key] = value; }
  }
  const prior = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = { createElement: () => new Node() };
  t.after(() => { if (prior) Object.defineProperty(globalThis, "document", prior); else delete globalThis.document; });
  const controls = new Node(), queue = new Node();
  const prompt = { value: "Exact draft", selectionStart: 2, selectionEnd: 7, closest: () => ({ querySelector: () => controls }), focus() { document.activeElement = this; } };
  let changed = 0;
  const choice = followUpMode(prompt, queue, () => "ctrlEnter", () => { changed++; });
  const state = { running: true, writable: true, draftSteerReason: "Attachments need a new turn" };
  choice.sync(state, false);
  const [label, select, reason] = controls.children;
  assert.equal(choice.current(), "queue");
  assert.equal(reason.hidden, true);
  select.value = "steer"; select.onchange(); choice.sync(state, false);
  assert.equal(changed, 1);
  assert.equal(choice.current(), "steer");
  assert.equal(queue.disabled, true);
  assert.equal(queue.attrs["aria-label"], "Steer");
  assert.equal(reason.textContent, state.draftSteerReason);
  document.activeElement = select;
  choice.sync({ ...state, running: false }, false);
  assert.equal(document.activeElement, prompt, "Hiding the focused selector returns to the draft");
  assert.equal(select.hidden, true); assert.equal(label.hidden, true);
  choice.sync({ ...state, draftSteerReason: "" }, false);
  assert.equal(choice.current(), "steer", "Selection persists across chat changes in this window");
  assert.equal(queue.disabled, false);
  assert.equal(prompt.value, "Exact draft");
  assert.deepEqual([prompt.selectionStart, prompt.selectionEnd], [2, 7]);
  assert.equal(followUpMode(prompt, queue, () => "enter", () => {}).current(), "queue", "Another window starts independently");
});

test("alternate follow-up requires exactly one primary modifier, independent of send preference", () => {
  const key = { key: "Enter", isComposing: false, shiftKey: true, altKey: false, ctrlKey: true, metaKey: false };
  assert.equal(alternateFollowUpKey(key), true);
  assert.equal(alternateFollowUpKey({ ...key, ctrlKey: false, metaKey: true }), true);
  for (const change of [{ isComposing: true }, { altKey: true }, { metaKey: true }, { ctrlKey: false }, { shiftKey: false }]) {
    assert.equal(alternateFollowUpKey({ ...key, ...change }), false);
  }
  for (const preference of ["enter", "ctrlEnter"]) assert.equal(submitKey(key, preference), false);
  assert.equal(submitKey({ ...key, shiftKey: false, ctrlKey: false }, "enter"), true);
  assert.equal(submitKey({ ...key, shiftKey: false, ctrlKey: false }, "ctrlEnter"), false);
});

test("steering eligibility explains unavailable drafts without changing the queue or review", () => {
  for (const mutate of [
    s => { s.workspace.online = false; },
    s => { s.pending.stopping = "requested"; },
    s => { s.block = { kind: "deletion" }; },
    s => { s.message.files = [{}]; },
    s => { s.message.quotes = ["quoted"]; },
    s => { s.message.plugins = ["other"]; },
    s => { s.message.prompt = " "; },
    s => { s.message.prompt = "x".repeat(65537); },
    s => { s.chat.selection = { kind: "reading", files: [] }; },
    s => { s.chat.queue.showReferences([{}]); },
    s => { for (let i = 0; i < 8; i++) s.chat.queue.add(message()); },
    s => { s.chat.queue.add(message()); s.chat.queue.pause(false); },
  ]) {
    const chat = { queue: new FollowUps() }, workspace = { active: chat, online: true };
    const pending = { chat, plugins: null, review: { request: "keep" } };
    const s = { chat, workspace, pending, message: message() };
    assert.equal(draftSteerReason(workspace, pending, undefined, s.message), "");
    mutate(s);
    const rows = chat.queue.messages;
    assert.notEqual(draftSteerReason(workspace, pending, s.block, s.message), "");
    assert.equal(chat.queue.messages, rows);
    assert.equal(pending.review.request, "keep");
  }
});
