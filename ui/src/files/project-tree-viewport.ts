// Scope: Bounded hierarchical file-tree DOM, measured layout, roving focus and logical keyboard navigation.
// Excludes: Directory requests, filename filtering, project lifetime and file activation policy.
import type { TreeSelection } from "./project-tree-selection";
import { treeItem } from "./project-tree-row";

export type TreeNode =
  | Readonly<{ kind: "file"; path: string; name: string }>
  | Readonly<{ kind: "folder"; path: string; name: string; expanded: boolean; children: readonly TreeNode[] }>
  | Readonly<{ kind: "notice"; id: string; message: string; tone: "loading" | "status" | "error"; retry?: () => void }>;

type Row = {
  node: TreeNode;
  key: string;
  parent?: Row;
  children: Row[];
  level: number;
  position: number;
  count: number;
  top: number;
  height: number;
  end: number;
};
type Mounted = { node: TreeNode; element: HTMLElement; control?: HTMLButtonElement; group?: HTMLElement };

function key(node: TreeNode): string {
  return node.kind === "notice" ? `notice:${node.id}` : `path:${node.path}`;
}

// The owner publishes expansion/loading synchronously, and supplies loaded
// collapsed children too. This viewport never expands on behalf of focusFile.
export function projectTreeViewport(
  root: HTMLElement,
  actions: {
    open(path: string): void;
    expand(path: string, expanded: boolean): void;
    selection?: Pick<TreeSelection, "active" | "has" | "choose" | "all">;
  },
  signal: AbortSignal,
): {
  // Complete hierarchy, including loaded collapsed descendants. Only focus
  // already inside this viewport moves when its logical control disappears.
  replace(nodes: readonly TreeNode[]): void;
  // Visible logical files only: mounts, scrolls, focuses and selects, but never
  // opens or expands. Hidden/collapsed/missing/disposed returns false unchanged.
  focusFile(path: string): boolean;
  // Focuses the first navigable row (including Retry) without selecting it.
  focusFirst(): boolean;
  clearSelection(): void;
  visibleFiles(): readonly string[];
  refreshSelection(): void;
  // Current mounted roving control, without focus, scrolling or activation.
  // Hidden, disposed and empty viewports return undefined for owner fallback.
  control(): HTMLElement | undefined;
} {
  let nodes: readonly TreeNode[] = [];
  let roots: Row[] = [];
  let rows: Row[] = [];
  let controls: Row[] = [];
  let byKey = new Map<string, Row>();
  const mounted = new Map<string, Mounted>();
  const heights = new Map<TreeNode, number>();
  let rowHeight = 28;
  let width = 0;
  let roving: string | undefined;
  let focusing: string | undefined;
  let selected: string | undefined;
  let frame = 0;
  let rendering = false;
  root.classList.add("tree-viewport");

  const visible = () => !signal.aborted && root.isConnected && root.checkVisibility({ visibilityProperty: true }) && !root.closest("[inert]");
  const navigable = (node: TreeNode) => node.kind !== "notice" || !!node.retry;
  const ownsFocus = () => root.contains(document.activeElement);

  function layout() {
    rows = [];
    controls = [];
    byKey = new Map();
    let top = 0;
    function walk(children: readonly TreeNode[], parent?: Row): Row[] {
      const count = children.filter(node => node.kind !== "notice").length;
      let position = 0;
      return children.map(node => {
        if (node.kind !== "notice") position++;
        const height = node.kind === "notice" ? heights.get(node) ?? (node.retry ? 68 : 40) : rowHeight;
        const row: Row = {
          node, key: key(node), parent, children: [], level: (parent?.level ?? 0) + 1,
          position, count, top, height, end: top + height,
        };
        top += height;
        rows.push(row);
        byKey.set(row.key, row);
        if (navigable(node)) controls.push(row);
        if (node.kind === "folder" && node.expanded) row.children = walk(node.children, row);
        row.end = top;
        return row;
      });
    }
    roots = walk(nodes);
  }

  function schedule() {
    if (frame || signal.aborted) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }

  // Keep existing controls in place. Replacing an ancestor's children wholesale
  // would drop native focus even when the focused control itself survived.
  function reconcile(parent: HTMLElement, children: readonly HTMLElement[]) {
    const keep = new Set(children);
    for (const child of Array.from(parent.children)) if (!keep.has(child as HTMLElement)) child.remove();
    let cursor = parent.firstElementChild;
    for (const child of children) {
      if (child !== cursor) parent.insertBefore(child, cursor);
      cursor = child.nextElementSibling;
    }
  }

  function create(row: Row): Mounted {
    const { node } = row;
    if (node.kind === "notice") {
      const element = document.createElement("div");
      element.className = "tree-notice";
      const message = document.createElement("p");
      message.role = node.tone === "error" ? "alert" : "status";
      message.className = node.tone === "loading" ? "tree-loading" : "";
      message.textContent = node.message;
      element.append(message);
      let control: HTMLButtonElement | undefined;
      if (node.retry) {
        control = document.createElement("button");
        control.type = "button";
        control.textContent = "Retry loading files";
        element.append(control);
      }
      return { node, element, control };
    }
    const control = treeItem(node.path, node.name, row.level, node.kind === "folder", false);
    if (node.kind === "file") return { node, element: control, control };
    const element = document.createElement("div");
    element.className = "tree-branch";
    element.role = "presentation";
    const group = document.createElement("div");
    group.role = "group";
    control.ariaOwnsElements = [group];
    element.append(control, group);
    return { node, element, control, group };
  }

  function update(row: Row, entry: Mounted) {
    const { node } = row;
    entry.node = node;
    if (entry.group) {
      entry.group.hidden = node.kind !== "folder" || !node.expanded;
      entry.group.style.setProperty("--tree-depth", String(row.level));
      entry.group.ariaBusy = String(row.children.some(child => child.node.kind === "notice" && child.node.tone === "loading"));
    }
    const control = entry.control;
    if (!control) return;
    control.tabIndex = row.key === roving ? 0 : -1;
    if (node.kind !== "notice") {
      control.ariaLevel = String(row.level);
      control.ariaPosInSet = String(row.position);
      control.ariaSetSize = String(row.count);
      control.ariaSelected = actions.selection?.active
        ? node.kind === "file" ? String(actions.selection.has(node.path)) : null
        : String(node.kind === "file" && node.path === selected);
      control.ariaCurrent = actions.selection?.active && node.kind === "file" && node.path === selected ? "true" : null;
      if (node.kind === "folder") control.ariaExpanded = String(node.expanded);
    }
    // A held callback belongs to this snapshot, never a replacement notice or
    // a newer expanded state. Detached rows cannot act as live menu targets.
    control.onclick = (event?: MouseEvent) => {
      if ((event && event.detail > 1) || !visible() || mounted.get(row.key) !== entry || entry.node !== node || !root.contains(control)) return;
      if (node.kind === "notice") node.retry?.();
      else if (node.kind === "folder") actions.expand(node.path, !node.expanded);
      else if (actions.selection?.active) actions.selection.choose(node.path, event?.shiftKey);
      else openFile(node.path);
    };
  }

  function openFile(path: string) {
    selected = path;
    render();
    actions.open(path);
  }

  function refreshSelection() {
    root.ariaMultiSelectable = actions.selection?.active ? "true" : null;
    for (const [id, entry] of mounted) {
      const row = byKey.get(id);
      if (row) update(row, entry);
    }
  }

  function render() {
    if (signal.aborted || rendering) return;
    rendering = true;
    const scrollTop = root.scrollTop;
    const keep = new Set<string>();
    const viewport = root.clientHeight || 600;
    const start = Math.max(0, root.scrollTop - viewport);
    const end = root.scrollTop + viewport * 2;
    function retain(row: Row | undefined) {
      while (row && !keep.has(row.key)) {
        keep.add(row.key);
        row = row.parent;
      }
    }
    // Binary search the visible preorder; ancestor wrappers remain real nested
    // groups, so native sticky headers stop at their own subtree boundary.
    let low = 0, high = rows.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const row = rows[middle];
      if (row && row.top + row.height < start) low = middle + 1;
      else high = middle;
    }
    for (const row of rows.slice(low)) {
      if (row.top >= end) break;
      retain(row);
    }
    retain(roving ? byKey.get(roving) : undefined);
    retain(focusing ? byKey.get(focusing) : undefined);
    for (const [id, entry] of mounted) {
      const row = byKey.get(id);
      if (!keep.has(id) || !row || entry.node.kind !== row.node.kind || (row.node.kind === "notice" && entry.node !== row.node)) {
        observer.unobserve(entry.element);
        entry.element.remove();
        mounted.delete(id);
      }
    }
    function children(items: readonly Row[]): HTMLElement[] {
      const result: HTMLElement[] = [];
      let gap = 0;
      function spacer() {
        if (!gap) return;
        const element = document.createElement("div");
        element.className = "tree-spacer";
        element.ariaHidden = "true";
        element.role = "presentation";
        element.style.blockSize = `${String(gap)}px`;
        result.push(element);
        gap = 0;
      }
      for (const row of items) {
        if (!keep.has(row.key)) { gap += row.end - row.top; continue; }
        spacer();
        let entry = mounted.get(row.key);
        if (!entry) {
          entry = create(row);
          mounted.set(row.key, entry);
          observer.observe(entry.element);
        }
        update(row, entry);
        if (entry.group) reconcile(entry.group, children(row.children));
        result.push(entry.element);
      }
      spacer();
      return result;
    }
    reconcile(root, children(roots));
    // Removing old ranges can transiently clamp scrollTop before their
    // replacement spacers are inserted. Restore only after the final DOM is
    // present; the browser still clamps naturally to its final scroll range.
    if (root.scrollTop !== scrollTop) root.scrollTop = scrollTop;
    root.ariaBusy = String(roots.some(row => row.node.kind === "notice" && row.node.tone === "loading"));
    rendering = false;
    measure();
  }

  function measure() {
    if (!visible() || !root.clientHeight) return;
    let changed = false;
    const nextWidth = root.clientWidth;
    if (width && nextWidth !== width) {
      heights.clear();
      changed = true;
    }
    width = nextWidth;
    for (const entry of mounted.values()) {
      const height = (entry.node.kind === "notice" ? entry.element : entry.control)?.getBoundingClientRect().height ?? 0;
      if (!height) continue;
      if (entry.node.kind === "notice") {
        if (Math.abs((heights.get(entry.node) ?? 0) - height) > 0.1) {
          heights.set(entry.node, height);
          changed = true;
        }
      } else if (Math.abs(rowHeight - height) > 0.1) {
        rowHeight = height;
        changed = true;
      }
    }
    if (changed) {
      const anchor = rows.find(row => row.top + row.height > root.scrollTop);
      const offset = anchor ? root.scrollTop - anchor.top : 0;
      layout();
      if (anchor) root.scrollTop = Math.max(0, (byKey.get(anchor.key)?.top ?? anchor.top) + offset);
      schedule();
    }
  }

  const observer = new ResizeObserver(() => { measure(); schedule(); });
  observer.observe(root);
  root.addEventListener("scroll", schedule, { signal, passive: true });

  function focus(row: Row | undefined, scroll = true): boolean {
    if (!row || !visible()) return false;
    const previous = roving;
    focusing = previous;
    const scrollTop = root.scrollTop;
    roving = row.key;
    if (scroll) {
      if (row.top < root.scrollTop) root.scrollTop = row.top;
      else if (row.top + row.height > root.scrollTop + root.clientHeight) {
        root.scrollTop = Math.max(0, row.top + row.height - root.clientHeight);
      }
    }
    render();
    const control = mounted.get(row.key)?.control;
    control?.focus({ preventScroll: true });
    focusing = undefined;
    if (control && document.activeElement === control) {
      render();
      return true;
    }
    roving = previous;
    root.scrollTop = scrollTop;
    render();
    return false;
  }

  root.addEventListener("focusin", event => {
    for (const [id, entry] of mounted) {
      if (entry.control !== event.target) continue;
      roving = id;
      for (const [other, current] of mounted) if (current.control) current.control.tabIndex = other === id ? 0 : -1;
      break;
    }
  }, { signal });
  root.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || (event.ctrlKey && event.metaKey)) return;
    const row = roving ? byKey.get(roving) : undefined;
    if (!row || mounted.get(row.key)?.control !== event.target) return;
    const picking = actions.selection?.active;
    if (picking && (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !event.isComposing) actions.selection?.all();
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" || event.key === " ") {
      if (event.repeat || event.isComposing || (event.shiftKey && event.key === "Enter")) {
        event.preventDefault();
      } else if (picking && row.node.kind === "file") {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Enter") openFile(row.node.path);
        else actions.selection?.choose(row.node.path, event.shiftKey);
      } else if (event.shiftKey) event.preventDefault();
      return;
    }
    if (event.isComposing) return;
    if (event.shiftKey) {
      if (!picking) return;
      const files = rows.filter(entry => entry.node.kind === "file");
      let target: Row | undefined;
      switch (event.key) {
        case "Home": target = files[0]; break;
        case "End": target = files.at(-1); break;
        case "ArrowDown": target = files.find(entry => entry.top > row.top); break;
        case "ArrowUp": target = files.filter(entry => entry.top < row.top).at(-1); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (target?.node.kind === "file" && focus(target)) actions.selection?.choose(target.node.path, true);
      return;
    }
    const index = controls.indexOf(row);
    switch (event.key) {
      case "Home": focus(controls[0]); break;
      case "End": focus(controls.at(-1)); break;
      case "ArrowDown": focus(controls[index + 1]); break;
      case "ArrowUp": focus(controls[index - 1]); break;
      case "ArrowRight":
        if (row.node.kind === "folder") {
          if (!row.node.expanded) actions.expand(row.node.path, true);
          else {
            const next = controls[index + 1];
            if (next && next.top < row.end) focus(next);
          }
        }
        break;
      case "ArrowLeft":
        if (row.node.kind === "folder" && row.node.expanded) actions.expand(row.node.path, false);
        else focus(row.parent);
        break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, { signal });

  signal.addEventListener("abort", () => {
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
    mounted.clear();
    heights.clear();
  }, { once: true });

  return {
    replace(next) {
      if (signal.aborted) return;
      const hadFocus = ownsFocus();
      const previous = roving ? byKey.get(roving) : undefined;
      const anchor = rows.find(row => row.top + row.height > root.scrollTop);
      const offset = anchor ? root.scrollTop - anchor.top : 0;
      const ancestors: string[] = [];
      for (let row = previous; row; row = row.parent) ancestors.push(row.key);
      nodes = next;
      const all = new Map<string, TreeNode>();
      function collect(children: readonly TreeNode[]) {
        for (const node of children) {
          all.set(key(node), node);
          if (node.kind === "folder") collect(node.children);
        }
      }
      collect(nodes);
      for (const node of heights.keys()) if (all.get(key(node)) !== node) heights.delete(node);
      if (selected && all.get(`path:${selected}`)?.kind !== "file") selected = undefined;
      layout();
      roving = ancestors.find(id => {
        const row = byKey.get(id);
        return row && navigable(row.node);
      }) ?? controls[0]?.key;
      let nextAnchor = anchor;
      while (nextAnchor && !byKey.has(nextAnchor.key)) nextAnchor = nextAnchor.parent;
      const scrollTop = nextAnchor
        ? (byKey.get(nextAnchor.key)?.top ?? 0) + (nextAnchor === anchor ? offset : 0)
        : root.scrollTop;
      render();
      if (root.scrollTop !== scrollTop) {
        root.scrollTop = Math.max(0, scrollTop);
        render();
      }
      if (hadFocus && visible() && roving) {
        if (roving !== previous?.key) focus(byKey.get(roving));
        else mounted.get(roving)?.control?.focus({ preventScroll: true });
      }
    },
    focusFile(path) {
      const row = byKey.get(`path:${path}`);
      if (!visible() || row?.node.kind !== "file") return false;
      if (!focus(row)) return false;
      selected = path;
      render();
      return true;
    },
    focusFirst: () => focus(controls[0]),
    clearSelection() { selected = undefined; render(); },
    visibleFiles: () => rows.flatMap(row => row.node.kind === "file" ? [row.node.path] : []),
    refreshSelection,
    control() {
      if (!visible() || !roving) return undefined;
      return mounted.get(roving)?.control;
    },
  };
}
