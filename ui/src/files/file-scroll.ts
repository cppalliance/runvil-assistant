// Scope: Per-snapshot and bounded /project/... scroll offset memory and animation-frame restoration across source and preview panes.
// Excludes: File content rendering and rich-preview toggling (file-options.ts) and tab selection (file-tabs.ts).
import type { Snapshot } from "./file-snapshot";
import type { FileTab } from "./file-tabs";

type Offset = { left: number; top: number };
type Position = { source?: Offset; preview?: Offset };
type Key = { file: Snapshot } | { project: string };
type Render = (file?: Snapshot, path?: string) => void;

// Retain only offsets. Snapshot keys are weak, and at most 50 project paths
// survive; every project activation still reads fresh bytes through its owner.
export function fileScroll(
  source: HTMLElement,
  preview: HTMLElement,
  current: () => FileTab | undefined,
): {
  render: (operation: Render) => Render;
  view: (operation: () => void) => void;
} {
  const snapshots = new WeakMap<Snapshot, Position>();
  const projects = new Map<string, Position>();
  let shown: Key | undefined;
  let frame = 0;

  const read = (key: Key) => ("file" in key ? snapshots.get(key.file) : projects.get(key.project));

  const save = () => {
    if (!shown || frame) return;
    const position = { ...read(shown) };
    for (const [name, pane] of [["source", source], ["preview", preview]] as const) {
      if (pane.checkVisibility()) {
        position[name] = { left: pane.scrollLeft, top: pane.scrollTop };
      }
    }
    if ("file" in shown) {
      snapshots.set(shown.file, position);
    } else {
      projects.delete(shown.project);
      projects.set(shown.project, position);
      if (projects.size > 50) {
        const oldest = projects.keys().next().value;
        if (oldest !== undefined) projects.delete(oldest);
      }
    }
  };

  source.addEventListener("scroll", save);
  preview.addEventListener("scroll", save);

  const transition = (operation: () => void, key: () => Key | undefined) => {
    save();
    cancelAnimationFrame(frame);
    frame = 0;
    shown = undefined;
    operation();
    shown = key();
    if (!shown) return;
    const position = read(shown);
    if (!position) return;
    // A snapshot can render before its panel becomes visible. Restore after
    // layout; a later loading/error/tab change cancels this pending callback.
    frame = requestAnimationFrame(() => {
      frame = 0;
      for (const [name, pane] of [["source", source], ["preview", preview]] as const) {
        const offset = position[name];
        if (offset && pane.checkVisibility()) {
          pane.scrollTo(offset.left, offset.top);
        }
      }
    });
  };

  return {
    render: operation => (file, path) => {
      transition(
        () => {
          operation(file, path);
        },
        () => {
          const tab = current();
          if (!file || !tab) return;
          if (tab.kind === "snapshot" && tab.file === file) return { file };
          if (tab.kind === "project" && tab.path === path) return { project: JSON.stringify([tab.project, tab.path]) };
          return undefined;
        },
      );
    },
    view(operation) {
      const key = shown;
      transition(operation, () => key);
    },
  };
}
