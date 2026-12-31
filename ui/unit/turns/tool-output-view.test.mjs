import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";
import { Node } from "./plain-activity.mjs";

const { activityHistory } = await loadSource("turns/activity-history.ts", { "./file-snapshot": "./turns/tool-output-view.mjs" });
class Element extends Node {
  attributes = new Map(); classList = { toggle() {} };
  setAttribute(name, value) { this.attributes.set(name, value); }
  before(node) {
    const parent = this.parentElement;
    node.remove(); node.parentElement = parent;
    parent.children.splice(parent.children.indexOf(this), 0, node);
  }
}
beforeEach(t => {
  const names = ["document", "outputSnapshots"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, { outputSnapshots: [], document: {
    createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag),
  } });
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
});
const nodes = root => [root, ...root.children.flatMap(nodes)];
function history() {
  const root = new Element("main"), status = new Element("p"), recorded = [];
  const view = activityHistory(root, status, {
    tool: (...args) => recorded.push(args), progress() {}, uncertainCall() {},
  }, false);
  return { root, view, recorded };
}

test("each terminal public output gets an independent literal snapshot and an explicit reader action", () => {
  const { root, view, recorded } = history();
  for (const [index, outcome] of ["completed", "failed", "declined"].entries()) {
    const text = "  <script>untrusted()</script>\n/project/AGENTS.md\n雪 " + outcome;
    const event = { kind: "output", step: index + 1, outcome, text };
    view.output({ tool: "files.read", step: event.step, permissions: [] }, event);
    event.text = "later event mutation";
    assert.deepEqual(outputSnapshots[index], { name: "files.read output (" + String(index + 1) + ")", text });
    assert.equal("path" in outputSnapshots[index], false, "A result cannot grant project-path authority");
  }
  assert.equal(recorded.length, 3);
  const actions = nodes(root).filter(node => node.className === "open-file");
  assert.equal(actions.length, 3);
  assert.ok(actions.every(node => node.textContent === "View output in Files" && node.ariaLabel === "View output in Files"));
  assert.equal(nodes(root).filter(node => node.tagName === "code").length, 3);
  assert.equal(nodes(root).some(node => node.tagName === "script"), false);
});

test("empty results and unknown outcomes never invent a file or expose permission descriptions as output", () => {
  const { root, view } = history();
  const description = { tool: "Unfinished tool", step: 1, permissions: [] };
  view.uncertainCall(description);
  view.blocked("Not an output record");
  view.output(description, { kind: "output", step: 1, outcome: "completed", text: "" });
  assert.deepEqual(outputSnapshots, []);
  assert.equal(nodes(root).find(node => node.tagName === "code").textContent, "No output");
});
