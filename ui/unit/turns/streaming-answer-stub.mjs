// Controller tests retain Markdown source without depending on browser DOM.
import { turn as plainTurn } from "../plain-turn.mjs";
export { duration } from "../plain-turn.mjs";
export function renderMarkdown(answer, source) { answer.source = source; }
export function streamingMarkdown(element) {
  return { element, render: source => { element.source = source; return true; }, preservesFocus: () => false, reset() {} };
}
export function turn() {
  const view = plainTurn();
  Object.assign(view.answer, { ownerDocument: { activeElement: null, getSelection: () => null }, contains: () => false });
  return view;
}
