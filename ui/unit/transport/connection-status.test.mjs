import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { connectionStatus } = await loadSource("transport/connection-status.ts");

test("connection display preserves offline precedence and resolves the current approval on activation", t => {
  const button = { setAttribute() {}, isConnected: false };
  globalThis.document = { createElement: () => button };
  t.after(() => { delete globalThis.document; });
  const status = { firstChild: null, label: "", replacements: 0,
    set textContent(text) { this.label = text; this.firstChild = null; button.isConnected = false; },
    replaceChildren(child) { this.firstChild = child; child.isConnected = true; this.replacements++; },
  };
  const active = { id: "active" }, other = { id: "other" }, latest = { id: "latest" };
  const pending = (chat, ariaLabel) => ({ chat, view: { activity: { approval: ariaLabel ? { ariaLabel } : undefined } } });
  const state = { online: false, active, live: [pending(other, "Review read")], offlineLabel: "History failed. Choose Reconnect to retry." };
  const selected = [];
  const display = connectionStatus(status, () => state, chat => selected.push(chat));
  display.sync();
  assert.equal(status.label, state.offlineLabel);
  button.onclick(); assert.deepEqual(selected, []);
  state.online = true; display.sync();
  assert.equal(button.textContent, "Review read · Ctrl+Alt+A");
  display.sync(); assert.equal(status.replacements, 1);
  // Even before a redraw, activation resolves the live target rather than the label.
  state.live = [pending(latest, "Review write")]; button.onclick();
  assert.deepEqual(selected, [latest]);
  state.live = [pending(other)]; display.sync();
  assert.equal(status.label, "Working in another chat");
  button.onclick(); assert.deepEqual(selected, [latest]);
  state.live = [pending(active, "Current review")]; display.sync();
  assert.equal(status.label, "");
});
