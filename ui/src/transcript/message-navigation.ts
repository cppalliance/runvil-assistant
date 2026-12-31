// Scope: Transcript message marker rail, hover/focus message preview, per-turn bookmark toggle, and previous/next prompt navigation.
// Excludes: Modal Go to turn dialog (go-to-turn.ts), Bookmarked turns dialog (turn-bookmarks.ts), and jump-to-bottom button (latest-message.ts).

import { turnMessages } from "./conversation-copy";
import { goToTurn, type GoToTurnAction } from "./go-to-turn";
import { turnBookmarks, type BookmarkedTurnsAction } from "./turn-bookmarks";

// Keep the markers outside the conversation log so a preview never
// becomes a new message, search result or quote selection.
export function messageNavigation(
  transcript: HTMLElement,
  rail: HTMLElement,
  host: {
    current: () => { id: string; body: HTMLElement } | undefined;
    reveal: () => void;
  },
): {
  show: (body?: HTMLElement) => void;
  append: (row: HTMLElement) => void;
  move: (next: boolean) => boolean;
  goToTurn: () => GoToTurnAction | undefined;
  bookmarkedTurns: () => BookmarkedTurnsAction | undefined;
} {
  const picker = goToTurn(transcript, { current: host.current, goTo });
  const bookmarks = turnBookmarks(transcript, { current: host.current, goTo });
  const list = document.createElement("div");
  const preview = document.createElement("div");
  const prompt = document.createElement("strong");
  const reply = document.createElement("p");
  const bookmark = document.createElement("button");
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const ribbon = document.createElementNS("http://www.w3.org/2000/svg", "path");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("aria-hidden", "true");
  ribbon.setAttribute(
    "d",
    "M5.8 2h4.4A2.8 2.8 0 0 1 13 4.8v7.275a1.5 1.5 0 0 1-2.25 1.3l-2-1.15a1.5 1.5 0 0 0-1.5 0l-2 1.15A1.5 1.5 0 0 1 3 12.075V4.8A2.8 2.8 0 0 1 5.8 2Z",
  );
  icon.append(ribbon);
  bookmark.type = "button";
  bookmark.className = "icon bookmark";
  bookmark.append(icon);
  list.className = "markers";
  preview.id = "message-preview";
  preview.role = "group";
  preview.ariaLabel = "Message preview";
  preview.hidden = true;
  preview.append(prompt, bookmark, reply);
  rail.append(list, preview);

  const markers = new Map<Element, HTMLButtonElement>();
  let selected: HTMLButtonElement | undefined;

  function dismiss() {
    selected?.removeAttribute("aria-describedby");
    selected = undefined;
    preview.hidden = true;
    bookmark.onclick = null;
    prompt.textContent = "";
    reply.textContent = "";
  }

  function position() {
    const first = transcript.querySelector("article");
    const margin = first ? first.getBoundingClientRect().left - transcript.getBoundingClientRect().left : 0;
    rail.hidden = markers.size < 4 || margin < 48;
    if (rail.hidden) dismiss();
  }
  new ResizeObserver(position).observe(transcript);

  const visible = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        const button = markers.get(entry.target);
        if (!button) continue;
        if (entry.isIntersecting) {
          button.setAttribute("aria-current", "true");
        } else {
          button.removeAttribute("aria-current");
        }
      }
      const first = list.querySelector<HTMLButtonElement>("[aria-current]");
      if (first && !selected && !rail.hidden) {
        if (first.offsetTop < list.scrollTop) {
          list.scrollTop = first.offsetTop;
        }
        const bottom = first.offsetTop + first.offsetHeight;
        if (bottom > list.scrollTop + list.clientHeight) {
          list.scrollTop = bottom - list.clientHeight;
        }
      }
    },
    { root: transcript, rootMargin: "-16px 0px 0px" },
  );

  function jump(question: Element, via: "click" | "drag" | "keyboard") {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    question.scrollIntoView({ block: "start", behavior: reduce || via === "drag" ? "instant" : "smooth" });
    if (via === "keyboard" || reduce) return;
    const flash = "color-mix(in srgb, var(--ink) 14%, transparent)";
    question.animate(
      [
        { backgroundColor: flash },
        { backgroundColor: flash, offset: 0.35 },
        { backgroundColor: "var(--panel)" },
      ],
      { duration: 1400, easing: "ease-out" },
    );
  }

  // Exact targets never fall back to another row when history is replaced.
  function goTo(row: HTMLElement, leave: () => void): boolean {
    const chat = host.current();
    const question = row.querySelector<HTMLElement>(".question");
    if (!chat || row.parentElement !== chat.body || !transcript.contains(chat.body) || !turnMessages(row) || !question) {
      return false;
    }
    leave();
    dismiss();
    host.reveal();
    question.tabIndex = -1;
    question.focus({ preventScroll: true });
    question.scrollIntoView({ block: "start", behavior: "instant" });
    return true;
  }

  // In the middle of a long answer, Up first returns to its prompt.
  // Within 24px of that prompt, Up moves to the preceding turn.
  function move(next: boolean) {
    const top = transcript.getBoundingClientRect().top + parseFloat(getComputedStyle(transcript).scrollPaddingTop);
    const questions = Array.from(markers.keys());
    let target: Element | undefined;
    for (const [index, question] of questions.entries()) {
      const offset = question.getBoundingClientRect().top - top;
      if (offset > 24) {
        if (next) target = question;
        break;
      }
      if (!next) target = offset < -24 ? question : questions[index - 1];
    }
    if (!target) return false;
    dismiss();
    jump(target, "keyboard");
    return true;
  }

  // Capture keeps the gesture alive if the pointer drifts outside the
  // narrow column. A click after dragging must not jump back to the start.
  let drag: { pointer: number; current: HTMLButtonElement } | undefined;
  let moved = false;
  list.onpointermove = event => {
    if (drag?.pointer !== event.pointerId || !(event.buttons & 1)) return;
    const rect = list.getBoundingClientRect();
    const y = Math.max(rect.top, Math.min(rect.bottom - 1, event.clientY));
    const target = document.elementFromPoint(rect.left + rect.width / 2, y);
    if (!(target instanceof HTMLButtonElement) || !list.contains(target) || target === drag.current) return;
    for (const [question, marker] of markers) {
      if (marker !== target) continue;
      moved = true;
      drag.current = marker;
      marker.focus({ preventScroll: true });
      jump(question, "drag");
      break;
    }
  };
  list.onlostpointercapture = event => {
    if (drag?.pointer === event.pointerId) drag = undefined;
  };

  function mark(row: HTMLElement) {
    const question = row.querySelector<HTMLElement>(".question");
    const controls = row.querySelector<HTMLElement>(".user-message > .question-actions");
    if (!question || !controls || !turnMessages(row)) return;
    const promptBookmark = controls.querySelector<HTMLButtonElement>(".bookmark-turn") ?? document.createElement("button");
    promptBookmark.type = "button";
    promptBookmark.className = "bookmark-turn";
    if (!promptBookmark.parentElement) controls.append(promptBookmark);
    const button = document.createElement("button");
    button.className = "marker";
    button.type = "button";
    button.setAttribute("aria-keyshortcuts", "ArrowRight");
    const label = "Jump to user message " + (markers.size + 1).toString();

    // A transcript row survives chat switches. The markers are transient.
    function syncBookmark() {
      const saved = row.hasAttribute("data-bookmarked");
      const actionLabel = saved ? "Remove bookmark" : "Bookmark turn";
      button.toggleAttribute("data-bookmarked", saved);
      button.ariaLabel = saved ? label + ", bookmarked turn" : label;
      promptBookmark.ariaPressed = String(saved);
      promptBookmark.textContent = actionLabel;
      if (selected === button) {
        bookmark.ariaPressed = String(saved);
        bookmark.ariaLabel = actionLabel;
        bookmark.title = actionLabel;
      }
    }
    syncBookmark();
    function toggleBookmark() {
      if (row.parentElement !== host.current()?.body || !turnMessages(row)) return;
      row.toggleAttribute("data-bookmarked");
      syncBookmark();
    }
    promptBookmark.onclick = toggleBookmark;
    promptBookmark.onkeydown = event => {
      const activation = event.key === "Enter" || event.key === " ";
      const modified =
        event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;
      if (activation && modified) event.preventDefault();
    };

    function reveal() {
      if (selected !== button) dismiss();
      selected = button;
      button.setAttribute("aria-describedby", preview.id);
      syncBookmark();
      bookmark.onclick = toggleBookmark;
      prompt.textContent = row.querySelector(".prompt-text")?.textContent.trim() || "(No content)";
      reply.textContent = row.querySelector<HTMLElement>(".answer")?.innerText.trim() ?? "";
      preview.hidden = false;
    }

    button.onpointerenter = () => {
      if (!bookmark.matches(":focus-visible")) reveal();
    };
    button.onfocus = reveal;
    button.onblur = event => {
      if (selected === button && event.relatedTarget !== bookmark) dismiss();
    };
    button.onkeydown = event => {
      if (event.key !== "ArrowRight" || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      reveal();
      bookmark.focus({ preventScroll: true });
    };
    button.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      moved = false;
      drag = { pointer: event.pointerId, current: button };
      button.setPointerCapture(event.pointerId);
      reveal();
    };
    button.onclick = event => {
      if (!moved || event.detail === 0) jump(question, "click");
    };
    list.append(button);
    markers.set(question, button);
    visible.observe(question);
  }

  bookmark.onblur = event => {
    if (event.relatedTarget !== selected) dismiss();
  };
  rail.onpointerleave = () => {
    if (!drag && !bookmark.matches(":focus-visible")) dismiss();
  };
  rail.onkeydown = event => {
    if (event.key !== "Escape" || !selected) return;
    event.stopPropagation();
    if (event.target === bookmark) selected.focus({ preventScroll: true });
    dismiss();
  };

  return {
    move,
    goToTurn: picker.action,
    bookmarkedTurns: bookmarks.action,
    show(body) {
      picker.sync();
      bookmarks.sync();
      drag = undefined;
      dismiss();
      visible.disconnect();
      markers.clear();
      list.replaceChildren();
      body?.querySelectorAll("article").forEach(mark);
      position();
    },
    append(row) {
      mark(row);
      position();
    },
  };
}
