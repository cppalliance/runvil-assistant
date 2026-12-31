// Scope: Pre-dialog focus, text selection, and ancestor scroll-offset snapshot shared by modal turn navigation dialogs.
// Excludes: Chat-identity guards and modal lifecycle in Go to turn (go-to-turn.ts) and Bookmarked turns (turn-bookmarks.ts).

// Restore only surviving focus, unchanged selections and connected scroll hosts.
// Callers guard chat identity before restoring; navigation success skips restore.
export function captureNavigationOrigin(transcript: HTMLElement): () => void {
  const origin = document.activeElement;
  const field = origin instanceof HTMLTextAreaElement || origin instanceof HTMLInputElement ? origin : undefined;
  const selection =
    field && field.selectionStart !== null && field.selectionEnd !== null
      ? {
          value: field.value,
          start: field.selectionStart,
          end: field.selectionEnd,
          direction: field.selectionDirection,
        }
      : undefined;
  const selected = document.getSelection();
  const range =
    selected?.anchorNode && selected.focusNode
      ? {
          anchor: selected.anchorNode,
          start: selected.anchorOffset,
          anchorText: selected.anchorNode.textContent,
          focus: selected.focusNode,
          end: selected.focusOffset,
          focusText: selected.focusNode.textContent,
        }
      : undefined;
  const scrolls = new Map<HTMLElement, { top: number; left: number }>();
  const remember = (node: Node | null) => {
    for (let item = node instanceof HTMLElement ? node : node?.parentElement; item; item = item.parentElement) {
      scrolls.set(item, { top: item.scrollTop, left: item.scrollLeft });
    }
  };
  remember(origin);
  remember(transcript);
  remember(range?.anchor ?? null);
  remember(range?.focus ?? null);
  return () => {
    if (origin instanceof HTMLElement && origin.isConnected && !origin.closest("[inert], :disabled")) {
      origin.focus({ preventScroll: true });
    }
    if (field?.isConnected && selection && field.value === selection.value) {
      field.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
    } else if (range?.anchor.isConnected && range.focus.isConnected) {
      const anchorMatches = range.anchor.textContent === range.anchorText;
      const focusMatches = range.focus.textContent === range.focusText;
      const anchorLimit =
        range.anchor.nodeType === Node.TEXT_NODE ? range.anchorText?.length ?? 0 : range.anchor.childNodes.length;
      const focusLimit =
        range.focus.nodeType === Node.TEXT_NODE ? range.focusText?.length ?? 0 : range.focus.childNodes.length;
      if (anchorMatches && focusMatches && range.start <= anchorLimit && range.end <= focusLimit) {
        document.getSelection()?.setBaseAndExtent(range.anchor, range.start, range.focus, range.end);
      }
    }
    for (const [item, position] of scrolls) {
      if (!item.isConnected) continue;
      item.scrollTop = position.top;
      item.scrollLeft = position.left;
    }
  };
}
