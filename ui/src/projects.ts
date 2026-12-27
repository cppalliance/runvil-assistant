import type { Project } from "./protocol";
import { projectMenu } from "./sidebar";

type Group = {
  readonly name: string;
  rename: (name: string) => void;
  list: HTMLUListElement;
  reveal: (chat?: HTMLButtonElement) => void;
  refresh: () => void;
};

const firstPage = 5;
const pageSize = 10;

function folderPages(list: HTMLUListElement, more: HTMLButtonElement, toggle: HTMLButtonElement) {
  let limit = firstPage;
  more.setAttribute("aria-controls", list.id);

  function refresh() {
    const action = list.hidden ? "Expand folder" : "Collapse folder";
    toggle.setAttribute("aria-label", action + " " + toggle.textContent.trim());
    const count = list.childElementCount;
    more.hidden = !!list.hidden || count <= firstPage;
    more.textContent = count > limit ? "Show more" : "Show less";
    Array.from(list.children).forEach((row, index) => {
      if (row instanceof HTMLLIElement) row.hidden = index >= limit;
    });
  }

  function show(open: boolean) {
    list.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    refresh();
  }

  toggle.onclick = () => { show(!!list.hidden); };
  more.onclick = () => {
    limit = list.childElementCount > limit ? limit + pageSize : firstPage;
    refresh();
    more.scrollIntoView({ block: "nearest" });
  };

  function reveal(chat?: HTMLButtonElement) {
    const row = chat?.closest("li");
    if (row?.hidden) {
      const position = Array.from(list.children).indexOf(row);
      while (position >= limit) limit += pageSize;
    }
    show(true);
  }

  show(true);
  return { refresh, reveal };
}

export function projectGroups(
  host: HTMLElement,
  template: HTMLTemplateElement,
  start: (id: string) => void,
  requestRemoval: (id: string, name: string) => void,
  preview: (button: HTMLButtonElement, id: string) => void,
): {
  add: (project: Project) => void;
  ids: () => IterableIterator<string>;
  remove: (id: string, recents: HTMLUListElement) => void;
  find: (id: string | null) => Group | undefined;
} {
  const folders = new Map<string, Group>();

  function add({ id, name }: Project) {
    const existing = folders.get(id);
    if (existing) {
      if (existing.name !== name) existing.rename(name);
      return;
    }
    const node = template.content.cloneNode(true);
    if (!(node instanceof DocumentFragment)) throw new Error("Missing project template");
    const root = node.querySelector(".project");
    const toggle = node.querySelector<HTMLButtonElement>(".folder");
    const label = toggle?.querySelector("span");
    const create = node.querySelector<HTMLButtonElement>(".start-chat");
    const options = node.querySelector<HTMLButtonElement>(".folder-options");
    const list = node.querySelector("ul");
    const more = node.querySelector<HTMLButtonElement>(".show-more");
    if (!root || !toggle || !label || !create || !list || !options || !more) throw new Error("Missing project controls");
    options.title = "Project options";
    options.setAttribute("aria-label", options.title);
    const menu = projectMenu(options, () => { requestRemoval(id, label.textContent); });
    options.after(menu);
    toggle.oncontextmenu = event => {
      event.preventDefault();
      options.focus();
      menu.showPopover();
    };
    preview(toggle, id);
    list.id = "chats-" + id;
    toggle.setAttribute("aria-controls", list.id);
    create.onclick = () => { start(id); };
    const pages = folderPages(list, more, toggle);
    const rename = (next: string) => {
      label.textContent = next;
      root.setAttribute("aria-label", next);
      create.title = "Start new chat in " + next;
      create.setAttribute("aria-label", create.title);
      pages.refresh();
    };
    rename(name);
    folders.set(id, { get name() { return label.textContent; }, rename, list, ...pages });
    host.append(node);
  }

  function remove(id: string, recents: HTMLUListElement) {
    const group = folders.get(id);
    if (!group) return;
    for (const row of group.list.children) row.removeAttribute("hidden");
    recents.prepend(...Array.from(group.list.children));
    group.list.closest(".project")?.remove();
    folders.delete(id);
  }

  return { add, remove, ids: () => folders.keys(), find: id => id === null ? undefined : folders.get(id) };
}
