export class Node {
  children = [];
  parentElement;
  textContent = "";
  attributes = new Map();
  listeners = new Map();
  classList = { toggle() {} };
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name); }
  addEventListener(name, action) { this.listeners.set(name, action); }
  focus() { document.activeElement = this; }
  click() { if (!this.disabled) this.onclick?.(); }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) {
      if (selector.split(",").some(part => part === node.tagName || part === `[role='${node.attributes.get("role")}']`)) return node;
    }
    return null;
  }
  checkVisibility() { return this.isConnected; }
  constructor(tagName) { this.tagName = tagName; }
  get isConnected() { return this.root || !!this.parentElement?.isConnected; }
  append(...nodes) { for (const node of nodes) { node.remove?.(); node.parentElement = this; this.children.push(node); } }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(node => node !== this);
    this.parentElement = undefined;
  }
  replaceChildren(...nodes) { for (const node of [...this.children]) node.remove(); this.append(...nodes); }
}
const noop = () => {};
export function activityHistory(element) {
  element.history = [];
  return { output: noop, uncertainCall: noop, finish: noop, instruction: noop,
    update: text => element.history.push(text), blocked: noop };
}
