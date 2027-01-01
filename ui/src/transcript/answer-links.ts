// Scope: Answer-bound hyperlink chooser snapshots, filtering, modal lifetime, and exact-anchor focus handoff.
// Excludes: Markdown parsing, citation provenance, browser opening, and clipboard execution.
import { copyButton } from "../shell/clipboard";
import { webDestination } from "../shell/web-links";

type Link = { anchor: HTMLAnchorElement; label: string; url: string };
let nextDialog = 0;

function capture(answer: HTMLElement) {
  const entries: Link[] = [], seen = new Set<string>();
  let size = 0, inspected = 0, limited = false;
  for (const anchor of answer.querySelectorAll<HTMLAnchorElement>("a.web-link")) {
    if (++inspected > 5000) { limited = true; break; }
    const url = webDestination(anchor.dataset.url ?? "");
    if (!url) continue;
    const label = anchor.textContent || url;
    const key = JSON.stringify([label, url]);
    if (seen.has(key)) continue;
    const bytes = new TextEncoder().encode(label + url).length;
    if (entries.length === 500 || size + bytes > 1024 * 1024) { limited = true; break; }
    size += bytes;
    seen.add(key);
    entries.push({ anchor, label, url });
  }
  return { entries, limited };
}

/** Mount the returned button in this answer's toolbar. It owns its temporary
 * dialog; choosing a link only focuses the existing anchor, never opens it. */
export function answerLinksButton(answer: HTMLElement): HTMLButtonElement | undefined {
  const { entries, limited } = capture(answer);
  if (!entries.length && !limited) return;
  const opener = document.createElement("button");
  opener.type = "button";
  opener.textContent = "Links in this answer";
  let active: HTMLDialogElement | undefined;
  const available = () => opener.isConnected && answer.isConnected && answer.checkVisibility()
    && opener.checkVisibility() && !answer.closest("[inert]");
  const intact = () => available() && entries.every(({ anchor, label, url }) => answer.contains(anchor)
    && webDestination(anchor.dataset.url ?? "") === url && (anchor.textContent || url) === label);
  opener.onclick = () => {
    if (active || document.querySelector("dialog[open]") || !intact()) return;
    const dialog = document.createElement("dialog");
    active = dialog;
    dialog.className = "answer-links";
    const id = "answer-links-" + String(++nextDialog);
    const heading = document.createElement("h2");
    heading.id = id; heading.textContent = "Links in this answer";
    dialog.setAttribute("aria-labelledby", id);
    const close = document.createElement("button");
    close.type = "button"; close.textContent = "Close";
    const header = document.createElement("header");
    header.append(heading, close);
    const input = document.createElement("input");
    input.type = "search"; input.id = id + "-query"; input.autocomplete = "off";
    const label = document.createElement("label");
    label.htmlFor = input.id; label.textContent = "Find links";
    const help = document.createElement("p");
    help.textContent = "Find hyperlinks in this answer. Go to link focuses it in the answer; activate the link to open your browser.";
    const notice = document.createElement("p");
    notice.hidden = !limited;
    notice.textContent = "This answer has too many links to list completely. Showing the first links within the list limit.";
    const list = document.createElement("ul");
    const empty = document.createElement("p");
    empty.role = "status"; empty.textContent = "No links match this search.";
    dialog.append(header, label, input, help, notice, list, empty);
    let composing = false;
    const rows = new Map<Link, HTMLLIElement>();
    const observer = new MutationObserver(() => { if (!intact()) finish(false); });
    function finish(restore: boolean) {
      if (active !== dialog) return;
      active = undefined;
      observer.disconnect();
      dialog.close();
      dialog.remove();
      if (restore && available()) opener.focus({ preventScroll: true });
    }
    function valid() {
      if (active === dialog && intact()) return true;
      finish(false);
      return false;
    }
    function go(entry: Link) {
      if (!valid() || composing) return;
      finish(false);
      if (!intact()) return;
      entry.anchor.scrollIntoView({ block: "center" });
      entry.anchor.focus({ preventScroll: true });
    }
    function update() {
      if (!valid()) return;
      const query = input.value.trim().toLocaleLowerCase();
      const filtered = entries.filter(entry => (entry.label + "\n" + entry.url).toLocaleLowerCase().includes(query));
      const focused = document.activeElement;
      const hadFocus = list.contains(focused);
      const visible: HTMLLIElement[] = [];
      for (const entry of filtered) {
        const existing = rows.get(entry);
        if (existing) { visible.push(existing); continue; }
        const row = document.createElement("li");
        const title = document.createElement("strong"); title.textContent = entry.label;
        const destination = document.createElement("p"); destination.textContent = entry.url;
        const navigate = document.createElement("button");
        navigate.type = "button"; navigate.textContent = "Go to link";
        navigate.onclick = () => { go(entry); };
        const copy = copyButton(entry.url, "Copy link");
        copy.addEventListener("click", event => {
          if (!valid() || composing) { event.preventDefault(); event.stopImmediatePropagation(); }
        }, true);
        row.append(title, destination, navigate, copy);
        rows.set(entry, row);
        visible.push(row);
      }
      list.replaceChildren(...visible);
      if (hadFocus && focused instanceof HTMLElement) {
        if (list.contains(focused)) focused.focus({ preventScroll: true });
        else input.focus();
      }
      empty.hidden = filtered.length !== 0;
    }
    input.oninput = update;
    dialog.addEventListener("compositionstart", () => { composing = true; });
    dialog.addEventListener("compositionend", () => { composing = false; });
    close.onclick = () => { finish(true); };
    dialog.oncancel = event => { event.preventDefault(); if (!composing) finish(true); };
    dialog.onclose = () => { finish(false); };
    dialog.addEventListener("keydown", event => {
      if (!valid()) return;
      if (event.key === "Escape" && (composing || event.isComposing)) {
        event.preventDefault(); event.stopImmediatePropagation(); return;
      }
      if (event.key === "Enter") {
        event.preventDefault(); event.stopImmediatePropagation();
        if (composing || event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.target instanceof HTMLButtonElement) {
          // Consume the initiating key through keyup after the anchor gets focus.
          const held = new AbortController();
          document.addEventListener("keydown", next => {
            if (next.key === "Enter") { next.preventDefault(); next.stopImmediatePropagation(); }
          }, { capture: true, signal: held.signal });
          document.addEventListener("keyup", next => { if (next.key === "Enter") held.abort(); }, { capture: true, signal: held.signal });
          window.addEventListener("blur", () => { held.abort(); }, { once: true, signal: held.signal });
          event.target.click();
        }
      } else if (event.key === "ArrowDown" && event.target === input && !composing && !event.isComposing
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault(); list.querySelector("button")?.focus();
      }
    }, true);
    document.body.append(dialog);
    update();
    dialog.showModal(); input.focus();
    observer.observe(document.body, { childList: true, subtree: true });
    observer.observe(answer, { characterData: true, attributes: true, childList: true, subtree: true });
  };
  return opener;
}
