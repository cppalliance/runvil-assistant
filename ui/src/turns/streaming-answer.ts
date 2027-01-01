// Scope: Accumulated provisional Markdown source, selection-safe painting, and animation-frame lifetime for one live answer.
// Excludes: Markdown parsing, committed answer rendering, turn recovery, and transcript scrolling.

export function streamingAnswer(element: HTMLElement, render: (source: string) => void): {
  append: (delta: string) => void;
  flush: () => void;
  reset: () => void;
} {
  let source = "";
  let frame: number | undefined;

  function flush() {
    if (frame === undefined) return;
    cancelAnimationFrame(frame);
    frame = undefined;
    render(source);
  }

  function paint() {
    const document = element.ownerDocument;
    const selection = document.getSelection();
    // Keep the user's selection and keyboard scroll target intact. The source
    // continues accumulating; it catches up when they leave the answer.
    if (element.contains(document.activeElement) ||
        (selection && !selection.isCollapsed && selection.containsNode(element, true))) {
      frame = requestAnimationFrame(paint);
      return;
    }
    flush();
  }

  return {
    append(delta) {
      source += delta;
      frame ??= requestAnimationFrame(paint);
    },
    flush,
    reset() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      source = "";
    },
  };
}
