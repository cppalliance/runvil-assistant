export class Node {
  children = [];
  parentElement;
  textContent = "";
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
export function activityIndicator() {
  return { status: new Node("p"), show: noop, stop: noop, resume: noop, finish: noop };
}
export function activityHistory() {
  return { output: noop, uncertainCall: noop, finish: noop, instruction: noop, update: noop, blocked: noop };
}
