import type { Project } from "./protocol";

type Group = { name: string; list: HTMLUListElement; expand: () => void };

export function projectGroups(
  host: HTMLElement,
  template: HTMLTemplateElement,
  start: (id: string) => void,
): {
  add: (project: Project) => void;
  find: (id: string | null) => Group | undefined;
} {
  const folders = new Map<string, Group>();

  function add({ id, name }: Project) {
    if (folders.has(id)) return;
    const node = template.content.cloneNode(true);
    if (!(node instanceof DocumentFragment)) throw new Error("Missing project template");
    const root = node.querySelector(".project");
    const toggle = node.querySelector<HTMLButtonElement>(".folder");
    const label = toggle?.querySelector("span");
    const create = node.querySelector<HTMLButtonElement>(".start-chat");
    const list = node.querySelector("ul");
    if (!root || !toggle || !label || !create || !list) throw new Error("Missing project controls");
    root.setAttribute("aria-label", name);
    label.textContent = name;
    list.id = "chats-" + id;
    toggle.setAttribute("aria-controls", list.id);
    function show(open: boolean) {
      if (!toggle || !list) return;
      list.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.title = open ? "Collapse folder" : "Expand folder";
      toggle.setAttribute("aria-label", toggle.title + " " + name);
    }
    toggle.onclick = () => { show(!!list.hidden); };
    show(true);
    create.title = "Start new chat in " + name;
    create.setAttribute("aria-label", create.title);
    create.onclick = () => { start(id); };
    folders.set(id, { name, list, expand: () => { show(true); } });
    host.append(node);
  }

  return { add, find: id => id === null ? undefined : folders.get(id) };
}
