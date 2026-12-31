export type SearchTarget = {
  // The actual chat object, shared across freshly constructed picker entries.
  identity: object;
  current: boolean;
  title: string;
  draft: string;
  body: HTMLElement;
  archived?: boolean;
  // Acknowledge only actual selection, never merely a restoration request.
  choose: (row?: Element, selected?: () => void) => void;
};

export type SearchReturnAction = { title: string; run: () => void };

// One excursion through search results, never a history stack. Selection
// success owns admission; failed archive restoration creates no return target.
export function searchReturn(editor: HTMLTextAreaElement, entries: () => SearchTarget[]): {
  begin: () => (destination: SearchTarget, choose: (selected: () => void) => void) => void;
  action: () => SearchReturnAction | undefined;
} {
  type Origin = {
    identity: object; text: string; start: number; end: number;
    direction: "forward" | "backward" | "none"; scroll: number;
  };
  let origin: Origin | undefined;
  let destination: object | undefined;
  let generation = 0;
  const current = () => entries().find(entry => entry.current);
  function available() {
    const found = entries().find(entry => entry.identity === origin?.identity);
    if (!found) origin = undefined;
    return found && !found.archived ? found : undefined;
  }
  return {
    begin() {
      const attempt = ++generation;
      const source = current();
      const captured = source && !source.archived ? {
        identity: source.identity, text: editor.value,
        start: editor.selectionStart, end: editor.selectionEnd, direction: editor.selectionDirection,
        scroll: source.body.parentElement?.scrollTop ?? 0,
      } : undefined;
      const continuing = !!origin && !!source && source.identity === destination && source.identity !== origin.identity;
      return (target, choose) => {
        if (generation !== attempt) return;
        let accepted = false;
        choose(() => {
          if (accepted || generation !== attempt || current()?.identity !== target.identity) return;
          accepted = true;
          if (!captured || target.identity === captured.identity) return;
          const live = entries().find(entry => entry.identity === captured.identity);
          if (!live || live.archived) return;
          if (!continuing || !origin) origin = captured;
          destination = target.identity;
        });
      };
    },
    action() {
      const target = available(), from = current()?.identity, saved = origin;
      if (!target || !saved || from === saved.identity) return;
      const attempt = generation;
      return {
        title: target.title,
        run() {
          if (generation !== attempt || origin !== saved || current()?.identity !== from) return;
          const live = available();
          if (!live || live.identity !== saved.identity) return;
          origin = destination = undefined;
          const returning = ++generation;
          let restored = false;
          live.choose(undefined, () => {
            if (restored || generation !== returning || current()?.identity !== saved.identity || document.activeElement !== editor) return;
            restored = true;
            const parent = live.body.parentElement;
            if (parent) parent.scrollTop = saved.scroll;
            if (editor.value === saved.text) editor.setSelectionRange(saved.start, saved.end, saved.direction);
          });
        },
      };
    },
  };
}
