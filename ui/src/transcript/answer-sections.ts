// Scope: Answer section snapshots, bounded filtering, and exact-heading focus navigation.
// Excludes: Markdown rendering, shared Find, turn navigation, and conversation or draft state.
type Section = { heading: HTMLElement; label: string; parent: string; depth: number; number: number; truncated: boolean };
let sequence = 0;
function capture(answer: HTMLElement) {
  const sections: Section[] = [], parents: Section[] = [];
  const walker = document.createTreeWalker(answer, NodeFilter.SHOW_ELEMENT);
  let inspected = 0, limited = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (++inspected > 5000) { limited = true; break; }
    if (!(node instanceof HTMLElement) || !/^H[2-6]$/u.test(node.tagName)) continue;
    let label = '', length = 0, truncated = false;
    for (const character of node.textContent.trim()) {
      if (length++ === 256) { truncated = true; break; }
      label += character;
    }
    if (!label) continue;
    if (sections.length === 200) { limited = true; break; }
    const depth = Number(node.tagName.slice(1));
    while (parents.length && (parents.at(-1)?.depth ?? 0) >= depth) parents.pop();
    const entry = { heading: node, label, parent: parents.at(-1)?.label ?? '', depth, number: sections.length + 1, truncated };
    sections.push(entry); parents.push(entry);
  }
  return { sections, limited };
}
/** Mount after authoritative rendering in this answer's toolbar. Replacement
 * rendering needs a new toolbar. Navigation focuses the exact captured heading. */
export function answerSectionsButton(answer: HTMLElement): HTMLButtonElement | undefined {
  if (capture(answer).sections.length < 2) return;
  const render = answer.firstChild;
  const opener = document.createElement('button'); opener.type = 'button'; opener.textContent = 'Sections in this answer';
  let active: HTMLDialogElement | undefined;
  const available = () => answer.isConnected && opener.isConnected && answer.checkVisibility()
    && opener.checkVisibility() && !answer.closest('[inert]');
  opener.onclick = () => {
    if (active || !available() || answer.firstChild !== render || document.querySelector('dialog[open], :popover-open')) return;
    const { sections, limited } = capture(answer);
    if (sections.length < 2) return;
    const dialog = document.createElement('dialog'); active = dialog; dialog.className = 'answer-sections';
    const id = 'answer-sections-' + String(++sequence);
    const title = document.createElement('h2'); title.id = id; title.textContent = 'Sections in this answer';
    dialog.setAttribute('aria-labelledby', id);
    const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Close';
    const header = document.createElement('header'); header.append(title, close);
    const input = document.createElement('input'); input.type = 'search'; input.id = id + '-query'; input.maxLength = 512; input.autocomplete = 'off';
    const label = document.createElement('label'); label.htmlFor = input.id; label.textContent = 'Find sections';
    const help = document.createElement('p'); help.textContent = 'Search the displayed heading labels in this list. Choose a section to continue reading there.';
    const notice = document.createElement('p'); notice.hidden = !limited;
    notice.textContent = 'Incomplete list: this answer exceeds the section list limit. Only the first listed headings can be searched here.';
    const shortened = document.createElement('p'); shortened.hidden = !sections.some(entry => entry.truncated);
    shortened.textContent = 'Long heading labels are shortened to 256 characters; their omitted text is not searched.';
    const list = document.createElement('ol');
    const empty = document.createElement('p'); empty.role = 'status'; empty.textContent = 'No sections match this search.';
    dialog.append(header, label, input, help, notice, shortened, list, empty);
    let composing = false;
    const intact = () => available() && answer.firstChild === render && sections.every(entry => answer.contains(entry.heading));
    const observer = new MutationObserver(records => {
      if (records.some(record => answer.contains(record.target)) || !intact()) finish(available());
    });
    function finish(restore: boolean) {
      if (active !== dialog) return;
      active = undefined; dialog.close();
      const unchanged = !observer.takeRecords().some(record => answer.contains(record.target));
      observer.disconnect(); dialog.remove();
      if (restore && available()) opener.focus({ preventScroll: true });
      return unchanged;
    }
    function valid() {
      if (active === dialog && intact() && !observer.takeRecords().some(record => answer.contains(record.target))) return true;
      finish(available()); return false;
    }
    function go(entry: Section) {
      if (composing || !valid()) return;
      if (!finish(false) || !intact()) return;
      const prior = entry.heading.getAttribute('tabindex');
      if (prior === null) entry.heading.setAttribute('tabindex', '-1');
      const cleanup = () => {
        if (prior === null && entry.heading.getAttribute('tabindex') === '-1') entry.heading.removeAttribute('tabindex');
      };
      try {
        entry.heading.focus({ preventScroll: true });
        if (intact() && document.activeElement === entry.heading) entry.heading.scrollIntoView({ block: 'start', behavior: 'instant' });
      } finally {
        // WebView2 blurs a focused heading when its temporary tabindex is
        // removed. Keep it outside sequential Tab order until focus leaves.
        if (prior === null && document.activeElement === entry.heading) entry.heading.addEventListener('blur', cleanup, { once: true });
        else cleanup();
      }
    }
    function update() {
      if (!valid()) return;
      const query = input.value.trim().toLocaleLowerCase(); list.replaceChildren();
      for (const entry of sections.filter(entry => entry.label.toLocaleLowerCase().includes(query))) {
        const row = document.createElement('li'); row.value = entry.number;
        const button = document.createElement('button'); button.type = 'button';
        button.textContent = entry.label + (entry.truncated ? '… (label shortened)' : '');
        button.onclick = () => { go(entry); }; row.append(button);
        if (entry.parent) { const parent = document.createElement('small'); parent.textContent = 'Within: ' + entry.parent; row.append(parent); }
        list.append(row);
      }
      empty.hidden = list.childElementCount > 0;
    }
    input.oninput = update; close.onclick = () => { finish(true); };
    dialog.oncancel = event => { event.preventDefault(); if (!composing) finish(true); };
    dialog.onclose = () => { finish(false); };
    dialog.addEventListener('compositionstart', () => { composing = true; });
    dialog.addEventListener('compositionend', () => { composing = false; });
    function holdUntilRelease(key: string) {
      const held = new AbortController();
      document.addEventListener('keydown', next => { if (next.key === key) { next.preventDefault(); next.stopImmediatePropagation(); } }, { capture: true, signal: held.signal });
      document.addEventListener('keyup', next => { if (next.key === key) held.abort(); }, { capture: true, signal: held.signal });
      window.addEventListener('blur', () => { held.abort(); }, { once: true, signal: held.signal });
    }
    dialog.addEventListener('keydown', event => {
      if (!valid()) return;
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!composing && !event.isComposing && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          holdUntilRelease('Escape'); finish(true);
        }
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault(); event.stopImmediatePropagation();
        if (composing || event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.target instanceof HTMLButtonElement) {
          holdUntilRelease('Enter');
          event.target.click();
        }
      } else if (event.key === 'ArrowDown' && event.target === input && !composing && !event.isComposing
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault(); list.querySelector('button')?.focus();
      }
    }, true);
    document.body.append(dialog); update(); dialog.showModal(); input.focus();
    observer.observe(document.body, { childList: true, subtree: true });
    observer.observe(answer, { childList: true, characterData: true, attributes: true, subtree: true });
  };
  return opener;
}
