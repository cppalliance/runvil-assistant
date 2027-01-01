import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";
import { Node } from "./plain-activity.mjs";

const { activity } = await loadSource("turns/activity.ts", {
  "./activity-history": "./turns/plain-activity.mjs",
});
beforeEach(t => {
  const names = ["document", "window", "IntersectionObserver", "requestAnimationFrame", "cancelAnimationFrame"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  globalThis.IntersectionObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.document = {
    hidden: true,
    createElement: tag => new Node(tag),
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
});
const request = number => ({ kind: "permission", id: "turn", step: 1, request: number,
  action: "Publish <draft>", target: "Unfamiliar target", details: [["Scope", "One"], ["Scope", "Two"]], automatic: false });
function open() {
  const view = activity("model", false, {}, () => "0s");
  view.element.root = true;
  view.toolStarted({ kind: "toolStarted", id: "turn", step: 1, name: "Unfamiliar" }, true);
  return view;
}
const nodes = root => [root, ...root.children.flatMap(nodes)];
function button(view, label) { return nodes(view.approval).find(node => node.tagName === "button" && node.textContent === label); }

test("literal ordered plugin metadata and four generic choices survive repeated questions", () => {
  const view = open(), answers = [];
  view.permission(request(1), decision => { answers.push([1, decision]); return true; });
  assert.deepEqual(nodes(view.approval).find(node => node.tagName === "dl").children.map(node => node.textContent),
    ["Action", "Publish <draft>", "Target", "Unfamiliar target", "Scope", "One", "Scope", "Two"]);
  const stale = button(view, "Allow once");
  stale.onclick();
  assert.equal(view.approval, undefined);
  stale.onclick();
  view.permissionResolved({ kind: "permissionResolved", step: 1, request: 1, approved: true }, true);
  view.permission(request(2), decision => { answers.push([2, decision]); return true; });
  stale.onclick();
  view.permission(request(1), () => { throw new Error("Stale replay"); });
  button(view, "Deny").onclick();
  assert.deepEqual(answers, [[1, "once"], [2, "deny"]]);
});

test("reconnection restores only the exact question and a resolved question cannot return", () => {
  const view = open(), answers = [];
  view.permission(request(2), decision => { answers.push(decision); return true; });
  view.suspend();
  view.resume({ approval: { step: 1, request: 1 }, approvalsForTurn: false }, true);
  assert.equal(view.approval, undefined);
  view.resume({ approval: { step: 1, request: 2 }, approvalsForTurn: false }, true);
  button(view, "Disable approvals until restart").onclick();
  assert.deepEqual(answers, ["disableApprovals"]);
  view.permissionResolved({ kind: "permissionResolved", step: 1, request: 2, approved: true }, true);
  view.resume({ approval: { step: 1, request: 2 }, approvalsForTurn: false }, true);
  assert.equal(view.approval, undefined);
});

const marker = { kind: "approvalsForTurn", id: "turn", step: 1, request: 1 };
const scopeText = view => view.element.children.find(node => node.tagName === "aside")?.children.map(node => node.textContent);
const active = ["Approvals allowed for this turn.", "Ends when this turn finishes or stops."];

test("turn choice keeps once emphasis and visible scope help; send and request resolution cannot confirm scope", () => {
  const view = open(), decisions = [];
  view.permission(request(1), decision => { decisions.push(decision); return true; });
  const choice = button(view, "Allow remaining approvals for this turn");
  const help = nodes(view.approval).find(node => node.id === choice.attributes.get("aria-describedby"));
  assert.equal(choice.attributes.get("aria-describedby"), help.id);
  assert.equal(help.textContent, "Allow remaining approvals for this turn covers this request and all later tool approval requests in this turn. Other chats and future turns keep their existing approval settings.");
  assert.equal(button(view, "Allow once").className, "allow");
  assert.equal(choice.className, undefined);
  choice.onclick(); choice.onclick();
  assert.deepEqual(decisions, ["turn"]);
  assert.equal(view.approval, undefined);
  assert.ok(nodes(view.element).some(node => node.textContent === "Sending decision…"));
  assert.equal(scopeText(view), undefined);
  view.permissionResolved({ kind: "permissionResolved", step: 1, request: 1, approved: true }, true);
  assert.equal(scopeText(view), undefined);
  view.approvalsForTurn(marker, true);
  assert.deepEqual(scopeText(view), active);
  view.output({ step: 1, outcome: "completed", text: "done" });
  assert.deepEqual(scopeText(view), active);
  view.end("Completed");
  assert.equal(scopeText(view), undefined);
  assert.deepEqual(view.element.history, ["Remaining approvals were allowed for this turn."]);
});

test("failed send retains exact review and a lost turn decision requires authoritative reconnect", () => {
  const view = open(); let accepted = false;
  view.permission(request(1), () => accepted);
  const original = view.approval;
  button(view, "Allow remaining approvals for this turn").onclick();
  assert.equal(view.approval, original);
  accepted = true;
  button(view, "Allow remaining approvals for this turn").onclick();
  view.suspend();
  assert.deepEqual(scopeText(view), ["Connection lost. Reconnect to confirm this turn’s approval scope."]);
  view.resume({ approval: { step: 1, request: 1 }, approvalsForTurn: false }, true);
  assert.equal(scopeText(view), undefined);
  assert.ok(button(view, "Allow remaining approvals for this turn"));
  view.resume({ approval: null, approvalsForTurn: true }, false);
  assert.deepEqual(scopeText(view), active);
  view.approvalsForTurn(marker, false);
  assert.deepEqual(scopeText(view), active, "a replayed marker cannot undo authoritative live scope");
  view.suspend();
  assert.deepEqual(scopeText(view), ["Connection lost. Reconnect to confirm this turn’s approval scope."]);
  view.resume({ approval: null, approvalsForTurn: true }, true);
  assert.deepEqual(scopeText(view), active);
  view.stop();
  assert.deepEqual(scopeText(view), active, "reconciled scope does not keep a lost-connection message while Stop is pending");
  assert.equal(view.approval, undefined);
});

test("cold markers produce historical evidence only; absent marker never confirms failed scope", () => {
  const cold = open();
  cold.approvalsForTurn(marker, false);
  assert.equal(scopeText(cold), undefined);
  cold.end("Stopped");
  assert.deepEqual(cold.element.history, ["Remaining approvals were allowed for this turn."]);
  const failed = open();
  failed.permission(request(1), () => true);
  button(failed, "Allow remaining approvals for this turn").onclick();
  failed.permissionResolved({ step: 1, request: 1, approved: true }, true);
  failed.end("Could not save approval for the rest of this turn. The original approved operation may already have run. Review its activity before retrying.");
  assert.equal(scopeText(failed), undefined);
  assert.deepEqual(failed.element.history, []);
});
