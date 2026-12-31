// Capture only scroll offsets. Find owns this snapshot's lifetime and restores
// its temporary disclosures before returning; layout changes may move the text.
export function captureFindPosition(root: HTMLElement): () => void {
  const offsets = [...root.querySelectorAll<HTMLElement>("pre, .table-scroll"), root]
    .map(node => ({ node, left: node.scrollLeft, top: node.scrollTop }));
  return () => {
    if (!root.isConnected) return;
    for (const { node, left, top } of offsets) {
      if (!root.contains(node)) continue;
      node.scrollLeft = left;
      node.scrollTop = top;
    }
  };
}
