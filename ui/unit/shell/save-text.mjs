export class Node {
  constructor(tag) { this.tag = tag; }
  children = []; attributes = new Map(); hidden = false; disabled = false;
  append(...children) { this.children.push(...children); }
  setAttribute(key, value) { this.attributes.set(key, value); }
}

export function conversationMarkdown(title, body) {
  return "# " + title + "\n\n" + body.source + "\n";
}

export function saveFixture(t) {
  const names = ["window", "document"];
  const previous = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const calls = [];
  let handler = async () => ({ kind: "saved" });
  globalThis.window = { __TAURI_INTERNALS__: { invoke(command, args) { calls.push({ command, args }); return handler(); } } };
  globalThis.document = { createElement: tag => new Node(tag) };
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
  return { calls, setHandler(next) { handler = next; } };
}
