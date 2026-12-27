import { connect } from "./connection";

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw new Error(`Missing ${id}`);
  return node;
}

const prompt = element("prompt", HTMLTextAreaElement);
const toggle = element("toggle", HTMLButtonElement);
const sidebar = element("sidebar", HTMLElement);
const chats = element("chats", HTMLUListElement);
const create = element("create", HTMLButtonElement);
const narrow = matchMedia("(width < 720px)");

function setSidebar(open: boolean) {
  sidebar.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.title = open ? "Hide sidebar" : "Show sidebar";
  toggle.setAttribute("aria-label", toggle.title);
}

setSidebar(!narrow.matches);
toggle.onclick = () => { setSidebar(sidebar.hidden === true); };
narrow.onchange = () => { setSidebar(!narrow.matches); };

type Draft = { text: string; button: HTMLButtonElement };
let active: Draft | undefined;

function select(draft?: Draft) {
  active?.button.removeAttribute("aria-current");
  active = draft;
  active?.button.setAttribute("aria-current", "page");
  prompt.value = draft?.text ?? "";
  if (narrow.matches) setSidebar(false);
  prompt.focus();
}

function addDraft(): Draft {
  const button = document.createElement("button");
  button.type = "button";
  const draft = { text: "", button };
  button.onclick = () => { select(draft); };
  const row = document.createElement("li");
  row.append(button);
  chats.prepend(row);
  button.setAttribute("aria-current", "page");
  return draft;
}

prompt.oninput = () => {
  if (!active && !prompt.value.trim()) return;
  active ??= addDraft();
  active.text = prompt.value;
  active.button.textContent = active.text.trim().split("\n")[0] || "New chat";
};

create.onclick = () => { select(); };
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
    event.preventDefault();
    select();
  }
  if (event.key === "Escape" && narrow.matches && !sidebar.hidden) {
    setSidebar(false);
    prompt.focus();
  }
});

prompt.focus();
connect(element("connection", HTMLElement), element("retry", HTMLButtonElement));
