// Scope: Debounced single-flight findFiles and cancelFindFiles protocol request/response state machine.
// Excludes: Composer @ autocomplete UI (file-mentions.ts) and Files panel filter tree UI (project-tree.ts).
import type { Command } from "../protocol";

// null is a failed lookup. An interrupted lookup returns undefined so the
// previous control can leave its loading state without stealing focus.
type ShowFiles = (paths: string[] | null | undefined) => void;
export type FileSearch = (query: string, show: ShowFiles) => () => void;

// The socket has one filename search. Cancel only the request we own,
// even when switching between the composer and the Files panel.
export function fileSearch(send: (command: Command) => boolean): {
  inProject: (project: string) => FileSearch;
  receive: (id: string, paths: string[] | null) => void;
  interrupt: () => void;
} {
  let active: { id: string; show: ShowFiles; cancel: () => void } | undefined;

  function interrupt() {
    const previous = active;
    previous?.cancel();
    previous?.show(undefined);
  }

  function receive(id: string, paths: string[] | null) {
    if (active?.id !== id) return;
    const { show } = active;
    active = undefined;
    show(paths);
  }

  const inProject = (project: string): FileSearch => (query, show) => {
    interrupt();
    const id = crypto.randomUUID();
    let sent = false;
    const timer = window.setTimeout(() => {
      sent = new TextEncoder().encode(query).length <= 256 && send({ kind: "findFiles", id, project, query });
      if (!sent) receive(id, null);
    }, 100);
    const cancel = () => {
      if (active?.id !== id) return;
      active = undefined;
      clearTimeout(timer);
      if (sent) send({ kind: "cancelFindFiles" });
    };
    active = { id, show, cancel };
    return cancel;
  };
  return { inProject, receive, interrupt };
}
