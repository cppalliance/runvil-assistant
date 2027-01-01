// Scope: Accumulated provisional Markdown source, selection-safe painting, and animation-frame lifetime for one live answer.
// Excludes: Markdown parsing, committed answer rendering, turn recovery, and transcript scrolling.

import type { StreamingMarkdown } from "../transcript/code-reading";

export function streamingAnswer(view: StreamingMarkdown, render: (source: string) => void = view.render): {
  append: (delta: string) => void;
  flush: () => void;
  reset: () => void;
} {
  const { element } = view;
  let source = "";
  let frame: number | undefined;

  function flush() {
    if (frame === undefined) return;
    cancelAnimationFrame(frame);
    frame = undefined;
    try {
      render(source);
    } catch (error) {
      // The callback may fail before or after replacing DOM. Retire its reading
      // resources, but retain the full source for a later append to repaint.
      view.reset();
      throw error;
    }
  }

  function paint() {
    const document = element.ownerDocument;
    const selection = document.getSelection();
    // Keep the user's selection and keyboard scroll target intact. The source
    // continues accumulating; it catches up when they leave the answer.
    if ((element.contains(document.activeElement) && !view.preservesFocus(document.activeElement)) ||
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
      view.reset();
    },
  };
}
