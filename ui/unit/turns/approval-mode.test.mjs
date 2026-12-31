import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { approvalMode } = await loadSource("turns/approval-mode.ts");
const { message } = await loadSource("transport/socket-events.ts");
const busy = "Finish or stop all running chats before enabling approvals.";

function fixture(t) {
  const nodes = [];
  globalThis.document = { createElement() {
    const node = { setAttribute() {} };
    nodes.push(node);
    return node;
  } };
  t.after(() => { delete globalThis.document; });
  const state = { online: true, running: false, sends: true };
  const commands = [], banner = { replaceChildren() {} };
  const mode = approvalMode(banner, {
    online: () => state.online, running: () => state.running,
    transmit(command) { commands.push(command); return state.sends; },
  });
  const [, button, reason] = nodes;
  return { state, commands, banner, mode, button, reason, click: () => button.onclick(),
    event: disabled => mode.receive({ kind: "approvalMode", disabled }),
    result: error => mode.receive({ kind: "enableApprovalsResult", error }) };
}

test("enable waits for server confirmation and suppresses duplicate clicks", t => {
  const f = fixture(t);
  assert.equal(f.banner.hidden, true);
  f.mode.ready(true);
  assert.equal(f.banner.hidden, false);
  assert.equal(f.button.disabled, false);
  f.click(); f.click();
  assert.deepEqual(f.commands, [{ kind: "enableApprovals" }]);
  assert.equal(f.banner.hidden, false);
  assert.equal(f.button.textContent, "Enabling approvals…");
  assert.equal(f.button.disabled, true);
  f.event(false);
  f.result(null);
  assert.equal(f.banner.hidden, true);
});

test("running chats and recovery block the action; server refusal permits explicit retry", t => {
  const f = fixture(t);
  f.mode.ready(true);
  f.state.running = true; f.mode.sync(); f.click();
  assert.equal(f.button.disabled, true);
  assert.equal(f.reason.textContent, busy);
  f.state.running = false; f.state.online = false; f.mode.sync(); f.click();
  assert.equal(f.button.disabled, true);
  assert.match(f.reason.textContent, /Reconnect/);
  assert.equal(f.commands.length, 0);
  f.state.online = true; f.mode.sync(); f.click(); f.result(busy);
  assert.equal(f.banner.hidden, false);
  assert.equal(f.reason.textContent, busy);
  assert.equal(f.button.disabled, false);
  f.click(); f.event(false); f.result(null);
  assert.equal(f.commands.length, 2);
  assert.equal(f.banner.hidden, true);
});

test("a success result never overwrites a newer disable notification", t => {
  const f = fixture(t);
  f.mode.ready(true); f.click(); f.event(false); f.event(true); f.result(null);
  assert.equal(f.banner.hidden, false);
  assert.equal(f.button.disabled, false);
  assert.equal(f.reason.textContent, "");
});

test("a success acknowledgement alone cannot release pending without authoritative mode", t => {
  const f = fixture(t);
  f.mode.ready(true); f.click(); f.result(null);
  assert.equal(f.banner.hidden, false);
  assert.equal(f.button.textContent, "Enabling approvals…");
  assert.equal(f.button.disabled, true);
  f.click();
  assert.equal(f.commands.length, 1);
  f.event(false);
  assert.equal(f.banner.hidden, true);
});

test("another window's enabled mode makes a delayed rejection irrelevant", t => {
  const f = fixture(t);
  f.mode.ready(true); f.click(); f.event(false); f.result(busy);
  assert.equal(f.banner.hidden, true);
  assert.equal(f.reason.textContent, "");
  f.event(true);
  assert.equal(f.reason.textContent, "");
  assert.equal(f.button.disabled, false);
});

test("lost reply ends pending and Ready reconciles without replay or another command", t => {
  for (const disabled of [false, true]) {
    const f = fixture(t);
    f.mode.ready(true); f.click();
    f.state.online = false; f.mode.disconnected();
    assert.equal(f.button.textContent, "Enable approvals");
    assert.equal(f.button.disabled, true);
    assert.match(f.reason.textContent, /confirm approval mode/);
    f.mode.ready(disabled);
    f.state.online = true; f.mode.sync();
    assert.equal(f.banner.hidden, !disabled);
    assert.deepEqual(f.commands, [{ kind: "enableApprovals" }]);
  }
});

test("failed transport leaves mode unchanged and allows a later explicit attempt", t => {
  const f = fixture(t);
  f.mode.ready(true); f.state.sends = false; f.click();
  assert.equal(f.banner.hidden, false);
  assert.equal(f.button.textContent, "Enable approvals");
  assert.match(f.reason.textContent, /Reconnect/);
  f.state.sends = true; f.mode.ready(true); f.click();
  assert.equal(f.commands.length, 2);
});

test("wire decoding accepts only the typed result", () => {
  for (const error of [null, busy]) {
    const event = { kind: "enableApprovalsResult", error };
    assert.deepEqual(message.parse(event), event);
  }
  for (const event of [{ kind: "enableApprovalsResult" }, { kind: "enableApprovalsResult", error: false }]) {
    assert.equal(message.safeParse(event).success, false);
  }
});
