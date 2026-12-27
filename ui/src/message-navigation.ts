// Keep the markers outside the conversation log so a preview never
// becomes a new message, search result or quote selection.
export function messageNavigation(transcript: HTMLElement, rail: HTMLElement): {
  show: (body?: HTMLElement) => void;
  append: (row: HTMLElement) => void;
  move: (next: boolean) => boolean;
} {
  const list = document.createElement("div");
  const preview = document.createElement("div");
  const prompt = document.createElement("strong");
  const reply = document.createElement("p");
  list.className = "markers";
  preview.id = "message-preview";
  preview.role = "tooltip";
  preview.hidden = true;
  preview.append(prompt, reply);
  rail.append(list, preview);

  const markers = new Map<Element, HTMLButtonElement>();
  let selected: HTMLButtonElement | undefined;

  function dismiss() {
    selected?.removeAttribute("aria-describedby");
    selected = undefined;
    preview.hidden = true;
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

  const visible = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const button = markers.get(entry.target);
      if (!button) continue;
      if (entry.isIntersecting) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    const first = list.querySelector<HTMLButtonElement>("[aria-current]");
    if (first && !selected && !rail.hidden) {
      if (first.offsetTop < list.scrollTop) list.scrollTop = first.offsetTop;
      const bottom = first.offsetTop + first.offsetHeight;
      if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }
  }, { root: transcript, rootMargin: "-16px 0px 0px" });

  function jump(question: Element, via: "click" | "drag" | "keyboard") {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    question.scrollIntoView({ block: "start", behavior: reduce || via === "drag" ? "instant" : "smooth" });
    if (via === "keyboard" || reduce) return;
    const flash = "color-mix(in srgb, var(--ink) 14%, transparent)";
    question.animate([
      { backgroundColor: flash },
      { backgroundColor: flash, offset: 0.35 },
      { backgroundColor: "var(--panel)" },
    ], { duration: 1400, easing: "ease-out" });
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
    if (!question) return;
    const button = document.createElement("button");
    button.className = "marker";
    button.type = "button";
    button.setAttribute("aria-label", "Jump to user message " + (markers.size + 1).toString());

    function reveal() {
      if (selected !== button) dismiss();
      selected = button;
      button.setAttribute("aria-describedby", preview.id);
      prompt.textContent = row.querySelector(".prompt-text")?.textContent.trim() || "(No content)";
      reply.textContent = row.querySelector<HTMLElement>(".answer")?.innerText.trim() ?? "";
      preview.hidden = false;
    }

    button.onpointerenter = reveal;
    button.onfocus = reveal;
    button.onblur = () => { if (selected === button) dismiss(); };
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

  rail.onpointerleave = () => { if (!drag) dismiss(); };
  rail.onkeydown = event => {
    if (event.key === "Escape") dismiss();
  };

  return {
    move,
    show(body) {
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
