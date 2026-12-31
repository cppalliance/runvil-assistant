export function answerActions(source, markdown) {
  return Object.assign(document.createElement("div"), { source, markdown });
}
export function turnMarkdown(row) { return row.markdown; }
