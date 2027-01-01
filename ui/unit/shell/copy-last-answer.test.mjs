import { toastSpy } from "./toast-spy.mjs";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "../load-source.mjs";

const { answerActions, chatClipboard } = await loadSource("shell/clipboard.ts", { "./file-snapshot": "./code-reader.mjs" });
class Node {
  children = []; parentElement = null; attributes = new Map(); className = ""; textContent = "";
  connected = false;
  classList = { add: value => { this.className += " " + value; }, toggle() {} };
  get isConnected() { return this.connected || !!this.parentElement?.isConnected; }
  get lastChild() { return this.children.at(-1); }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); } }
  replaceChildren(...nodes) { for (const node of [...this.children]) node.remove(); this.append(...nodes); }
  insertBefore(node, target) { node.remove(); node.parentElement = this; this.children.splice(this.children.indexOf(target), 0, node); }
  remove() {
    if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  querySelectorAll(selector) {
    const nodes = this.children.flatMap(child => [child, ...child.querySelectorAll("*")]);
    return selector === "*" ? nodes : nodes.filter(node => selector === ".answer-actions" && node.className === "answer-actions");
  }
  setAttribute(name, value) { this.attributes.set(name, value); }
}
beforeEach(t => {
  const previous = new Map(["document", "codeSnapshots", "navigator", "window"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries({
    codeSnapshots: [], document: { createElement: () => new Node(), createElementNS: () => new Node() },
    navigator: { clipboard: { writeText: async () => {} } }, window: { setTimeout: () => 0 },
  })) Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
});
function fixture() {
  const transcript = new Node(), body = new Node(), writes = [];
  const { toasts, notice } = toastSpy();
  transcript.connected = true; transcript.append(body);
  navigator.clipboard.writeText = async text => { writes.push(text); };
  const clipboard = chatClipboard(transcript, toasts);
  const answer = (source, completed = true, parent = body) => {
    const row = new Node(), controls = answerActions(source, "Unrelated whole-turn text", { completed });
    row.append(controls); parent.append(row); return controls;
  };
  return { transcript, body, notice, writes, clipboard, answer };
}

test("last completed answer copies canonical Markdown without rendering or whole-turn normalization", async () => {
  const f = fixture();
  const source = " \r\n# 雪 🙂\r\n\r\n```text\r\n\tkeep spaces  \r\n```\r\n<script>literal</script>\r\n ";
  const controls = f.answer(source);
  controls.textContent = "Different rendered content and button labels";
  const selected = f.clipboard.lastAnswer();
  assert.ok(selected); assert.equal(f.clipboard.lastAnswer().id, selected.id);
  await selected.run(); assert.deepEqual(f.writes, [source]);
  assert.match(f.notice.textContent, /copied/iu);
});

test("later partial, retained provisional and empty answers do not replace the previous completed answer", async () => {
  const f = fixture();
  assert.equal(f.clipboard.lastAnswer(), undefined);
  f.answer("Partial only", false); f.answer("");
  const provisional = answerActions("Retained fragment", "Stopped turn"); f.body.append(provisional);
  assert.equal(f.clipboard.lastAnswer(), undefined);
  f.answer("Completed answer"); const selected = f.clipboard.lastAnswer();
  f.answer("Later partial", false); f.answer("");
  assert.equal(f.clipboard.lastAnswer().id, selected.id);
  await selected.run(); assert.deepEqual(f.writes, ["Completed answer"]);
});

test("equal text has distinct answer identity and a stale choice cannot silently copy the new latest answer", async () => {
  const f = fixture(); f.answer("Same exact answer");
  const previous = f.clipboard.lastAnswer();
  f.answer("Same exact answer"); const current = f.clipboard.lastAnswer();
  assert.notEqual(previous.id, current.id);
  await previous.run(); assert.deepEqual(f.writes, []);
  await current.run(); assert.deepEqual(f.writes, ["Same exact answer"]);
});

test("removing a selected answer or switching chats invalidates the captured action", async () => {
  const f = fixture(); f.answer("Earlier answer"); const latest = f.answer("Latest answer");
  const removed = f.clipboard.lastAnswer(); latest.remove();
  await removed.run(); assert.deepEqual(f.writes, []);
  const oldChat = f.clipboard.lastAnswer(), nextBody = new Node();
  f.transcript.replaceChildren(nextBody); f.clipboard.clear();
  f.answer("New chat answer", true, nextBody);
  await oldChat.run(); assert.deepEqual(f.writes, []);
  await f.clipboard.lastAnswer().run(); assert.deepEqual(f.writes, ["New chat answer"]);
});

test("clipboard failure is visible and retry copies the same captured source without rebuilding the answer", async () => {
  const f = fixture(); f.answer("Retry this exact answer\r\n");
  const selected = f.clipboard.lastAnswer();
  navigator.clipboard.writeText = async () => { throw Error("Clipboard unavailable"); };
  await selected.run(); assert.match(f.notice.textContent, /fail/iu); assert.deepEqual(f.writes, []);
  navigator.clipboard.writeText = async text => { f.writes.push(text); };
  await selected.run(); assert.deepEqual(f.writes, ["Retry this exact answer\r\n"]);
  assert.match(f.notice.textContent, /copied/iu);
});

test("an in-flight copy keeps its captured source and old-chat completion cannot overwrite new feedback", async () => {
  const f = fixture(); f.answer("Original source\r\n");
  let finish;
  navigator.clipboard.writeText = text => { f.writes.push(text); return new Promise(resolve => { finish = resolve; }); };
  const pending = f.clipboard.lastAnswer().run();
  assert.deepEqual(f.writes, ["Original source\r\n"]);
  const nextBody = new Node(); f.transcript.replaceChildren(nextBody); f.clipboard.clear();
  assert.equal(f.notice.textContent, "");
  f.answer("New chat answer", true, nextBody);
  navigator.clipboard.writeText = async () => { throw Error("New clipboard failure"); };
  await f.clipboard.lastAnswer().run(); const currentNotice = f.notice.textContent;
  assert.match(currentNotice, /fail/iu);
  finish(); await pending;
  assert.equal(f.notice.textContent, currentNotice);
  assert.deepEqual(f.writes, ["Original source\r\n"]);
});
