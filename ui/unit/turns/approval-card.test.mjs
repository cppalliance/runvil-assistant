import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";
import { Node } from "./plain-activity.mjs";
const { approvalCard } = await loadSource("turns/approval-card.ts");
const nodes = root => [root, ...root.children.flatMap(nodes)];
let frame, canceled;
beforeEach(t => {
  const names = ["document", "window", "Element", "requestAnimationFrame", "cancelAnimationFrame"];
  const previous = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const body = new Node("body"); body.root = true;
  globalThis.document = { body, activeElement: body, hasFocus: () => true, querySelector: () => null, createElement: tag => new Node(tag) };
  globalThis.Element = Node;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.requestAnimationFrame = action => { frame = action; return 1; };
  canceled = false;
  globalThis.cancelAnimationFrame = () => { canceled = true; };
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
});
const request = { action: "Read <private>", target: "/exact", details: [["Scope", "First"], ["Scope", "Second"]] };
function open(decide = () => true) {
  const view = approvalCard("Read", request, decide); document.body.append(view.element); return view;
}
function key(view, key, extras = {}) {
  const event = { key, target: view.element, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extras };
  view.element.listeners.get("keydown")(event); return event;
}
test("auto-focus only idle body and cleanup cancels its frame", () => {
  const view = open(); frame();
  assert.equal(document.activeElement.getAttribute("aria-label"), "Allow once");
  document.activeElement = new Node("textarea");
  const second = open(); frame(); assert.equal(document.activeElement.tagName, "textarea");
  second.dispose(); assert.ok(canceled); view.dispose();
});
test("local keys choose exact action once, with native button and editor exceptions", () => {
  const decisions = [], view = open(decision => { decisions.push(decision); return true; });
  const button = nodes(view.element).find(node => node.getAttribute("aria-label") === "Deny");
  key(view, "Enter", { target: button });
  key(view, "Enter", { target: new Node("a") });
  key(view, "Enter", { target: new Node("textarea") });
  assert.ok(key(view, "Enter", { repeat: true }).prevented);
  assert.ok(key(view, "Enter", { isComposing: true }).prevented);
  key(view, "Enter", { ctrlKey: true }); assert.deepEqual(decisions, []);
  key(view, "Escape"); key(view, "Enter"); assert.deepEqual(decisions, ["deny"]);
});
test("local non-queue result retains controls; queued and disposed callbacks cannot resend", () => {
  let accepted = false; const decisions = [];
  const view = open(decision => { decisions.push(decision); return accepted; });
  const once = nodes(view.element).find(node => node.getAttribute("aria-label") === "Allow once");
  once.click(); assert.equal(nodes(view.element).find(node => node.tagName === "h2").textContent, "Allow Read?");
  accepted = true; once.click(); once.click(); assert.deepEqual(decisions, ["once", "once"]);
  view.dispose(); once.click(); assert.deepEqual(decisions, ["once", "once"]);
});
test("Escape in options returns the exact trigger without a decision", () => {
  const decisions = [], view = open(decision => { decisions.push(decision); return true; });
  const menu = nodes(view.element).find(node => node.getAttribute("role") === "menu");
  const trigger = nodes(view.element).find(node => node.getAttribute("aria-haspopup") === "menu");
  menu.hidePopover = () => menu.listeners.get("beforetoggle")({ newState: "closed" });
  menu.listeners.get("beforetoggle")({ newState: "open" });
  menu.listeners.get("keydown")({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(document.activeElement, trigger); assert.deepEqual(decisions, []);
  key(view, "Enter", { target: trigger }); assert.deepEqual(decisions, []);
});
