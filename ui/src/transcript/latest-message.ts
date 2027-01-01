// Scope: Floating jump-to-latest-message button visibility, scroll-state class, and bottom scroll action on #transcript.
// Excludes: Per-turn marker rail and keyboard turn jumping (message-navigation.ts) and turn row creation (transcript.ts).

// Keep the latest-message control aligned with scrolling and transcript layout.
export function latestMessage(
  transcript: HTMLElement,
  prompt: HTMLTextAreaElement,
  button: HTMLButtonElement,
): {
  pinnedToBottom: () => boolean;
  sync: () => void;
  observe: (body: HTMLElement) => void;
  unobserve: (body: HTMLElement) => void;
} {
  let jump: { body: Element; top: number } | undefined;
  const maximum = () => Math.max(0, transcript.scrollHeight - transcript.clientHeight);
  const gap = () => maximum() - transcript.scrollTop;
  const pinnedToBottom = () => gap() < 10;
  const cancelJump = () => {
    const previous = jump;
    jump = undefined;
    if (previous?.body === transcript.firstElementChild) {
      transcript.scrollTo({ top: transcript.scrollTop, behavior: "instant" });
    }
  };
  const sync = () => {
    if (jump?.body !== transcript.firstElementChild) jump = undefined;
    transcript.classList.toggle("scrolled", transcript.scrollTop > 0);
    const hidden = !!transcript.hidden || gap() <= 96;
    if (hidden && document.activeElement === button) {
      prompt.focus({ preventScroll: true });
    }
    button.setAttribute("aria-hidden", String(hidden));
    button.tabIndex = hidden ? -1 : 0;
  };
  transcript.onscroll = sync;
  transcript.addEventListener("scrollend", event => {
    // An earlier canceled scroll can finish after a newer jump starts. Retire
    // only once this jump has reached its own (possibly clamped) destination.
    if (event.target === transcript && jump && Math.abs(transcript.scrollTop - Math.min(jump.top, maximum())) <= 1) {
      jump = undefined;
    }
  });
  transcript.addEventListener("wheel", event => {
    if (!event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
      && Math.abs(event.deltaY) > Math.abs(event.deltaX)) cancelJump();
  }, { passive: true });
  transcript.addEventListener("pointerdown", event => {
    if (!event.defaultPrevented) cancelJump();
  });
  const layout = new ResizeObserver(sync);
  layout.observe(transcript);
  button.onclick = () => {
    const body = transcript.firstElementChild;
    if (!body || transcript.hidden) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    jump = reduce ? undefined : { body, top: maximum() };
    transcript.scrollTo({ top: transcript.scrollHeight, behavior: reduce ? "instant" : "smooth" });
    prompt.focus({ preventScroll: true });
  };
  return {
    pinnedToBottom,
    sync,
    observe: body => {
      layout.observe(body);
    },
    unobserve: body => {
      if (jump?.body === body) cancelJump();
      layout.unobserve(body);
    },
  };
}
