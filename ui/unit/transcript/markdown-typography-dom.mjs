export class Node {
  constructor(tag, value = "") { this.tag = tag; this.value = value; }
  children = []; attributes = new Map(); className = "";
  classList = {
    add: value => { this.className = [this.className, value].filter(Boolean).join(" "); },
    remove: value => { this.className = this.className.split(" ").filter(name => name !== value).join(" "); },
    toggle: (value, force) => {
      const present = this.className.split(" ").includes(value);
      const enabled = force ?? !present;
      if (enabled && !present) this.classList.add(value);
      if (!enabled && present) this.classList.remove(value);
      return enabled;
    },
  };
  get textContent() { return this.value + this.children.map(child => child.textContent).join(""); }
  set textContent(value) { this.value = value; this.children = []; }
  append(...values) {
    for (let value of values) {
      if (typeof value === "string") value = new Node("text", value);
      if (value.tag === "fragment") this.append(...value.children);
      else this.children.push(value);
    }
  }
  replaceChildren(...nodes) { this.children = []; this.value = ""; this.append(...nodes); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  createTHead() { const head = new Node("thead"); this.append(head); return head; }
  createTBody() { const body = new Node("tbody"); this.append(body); return body; }
  insertRow() { const row = new Node("tr"); this.append(row); return row; }
}
class OrderedList extends Node { constructor() { super("ol"); } }
export const nodes = root => [root, ...root.children.flatMap(nodes)];
export function installMarkdownDOM(t) {
  const previous = new Map(["document", "HTMLOListElement"].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  globalThis.HTMLOListElement = OrderedList;
  globalThis.document = {
    createElement: tag => tag === "ol" ? new OrderedList() : new Node(tag),
    createElementNS: (_, tag) => new Node(tag), createDocumentFragment: () => new Node("fragment"),
  };
  t.after(() => { for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  } });
}
