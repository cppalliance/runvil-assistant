import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "./load-source.mjs";
import { Node } from "./plain-activity.mjs";

const { activity } = await loadSource("activity.ts", {
  "./activity-history": "./plain-activity.mjs", "./activity-indicator": "./plain-activity.mjs",
});
beforeEach(t => {
  globalThis.document = { createElement: tag => new Node(tag) };
  t.after(() => { delete globalThis.document; });
});
const request = number => ({ kind: "permission", id: "turn", step: 1, request: number,
  action: "Publish <draft>", target: "Unfamiliar target", details: [["Scope", "One"], ["Scope", "Two"]], automatic: false });
function open() {
  const view = activity("model", false, {}, () => "0s");
  view.element.root = true;
  view.toolStarted({ kind: "toolStarted", id: "turn", step: 1, name: "Unfamiliar" }, true);
  return view;
}
function button(view, label) { return view.approval.children.at(-1).children.find(node => node.textContent === label); }

test("literal ordered plugin metadata and three generic choices survive repeated questions", () => {
  const view = open(), answers = [];
  view.permission(request(1), decision => { answers.push([1, decision]); return true; });
  assert.deepEqual(view.approval.children[1].children.map(node => node.textContent),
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
  view.resume({ step: 1, request: 1 }, true);
  assert.equal(view.approval, undefined);
  view.resume({ step: 1, request: 2 }, true);
  button(view, "Disable approvals until restart").onclick();
  assert.deepEqual(answers, ["disableApprovals"]);
  view.permissionResolved({ kind: "permissionResolved", step: 1, request: 2, approved: true }, true);
  view.resume({ step: 1, request: 2 }, true);
  assert.equal(view.approval, undefined);
});
