import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadSource } from "./load-source.mjs";

const { answerActions } = await loadSource("clipboard.ts", { "./file-snapshot": "./code-reader.mjs" });
class Node {
  children = []; attributes = new Map(); className = ""; textContent = "";
  classList = { add: value => { this.className += " " + value; }, toggle() {} };
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  insertBefore(node, target) { this.children.splice(this.children.indexOf(target), 0, node); }
  get lastChild() { return this.children.at(-1); }
  setAttribute(name, value) { this.attributes.set(name, value); }
}
beforeEach(t => {
  const names = ["document", "codeSnapshots", "navigator", "window"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries({
    codeSnapshots: [], document: { createElement: () => new Node(), createElementNS: () => new Node() },
    navigator: { clipboard: { writeText: async () => {} } }, window: { setTimeout: () => 0 },
  })) Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
});
const action = (controls, label) => controls.children.find(node => node.attributes.get("aria-label") === label);

test("completed answer snapshots retain canonical Markdown and independent identity, while Copy keeps its source", async () => {
  const source = "# 雪 🙂\r\n\r\n```js\r\n\tline();  \r\n```\r\n<script>literal</script>";
  const controls = answerActions(source, "Whole turn", { viewInFiles: true });
  const second = answerActions(source, "Another turn", { viewInFiles: true });
  assert.deepEqual(codeSnapshots, [{ name: "Answer.md", text: source }, { name: "Answer.md", text: source }]);
  assert.notEqual(codeSnapshots[0], codeSnapshots[1], "Equal answer text and labels must not merge tabs");
  assert.ok(action(controls, "View answer in Files"));
  assert.ok(action(second, "View answer in Files"));
  const copied = [];
  navigator.clipboard.writeText = async text => { copied.push(text); };
  action(controls, "Copy").onclick();
  action(controls, "Copy turn as Markdown").onclick();
  await Promise.resolve();
  assert.deepEqual(copied, [source, "Whole turn"]);
});

test("ordinary and incomplete callers do not expose a completed answer reader; large snapshots remain exact", () => {
  for (const options of [undefined, {}, { viewInFiles: false }]) {
    const controls = answerActions("Incomplete **text", "Turn with failure", options);
    assert.equal(action(controls, "View answer in Files"), undefined);
    assert.ok(action(controls, "Copy"));
  }
  answerActions("", "Turn", { viewInFiles: true });
  assert.deepEqual(codeSnapshots, []);
  const source = "# Large\n" + "雪\r\n".repeat(15000);
  answerActions(source, "Turn", { viewInFiles: true });
  assert.deepEqual(codeSnapshots, [{ name: "Answer.md", text: source }], "The viewer owns its existing rich-render bound; the snapshot is never clipped");
});
