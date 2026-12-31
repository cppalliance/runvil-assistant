// Scope: Floating jump-to-latest-message button visibility, scroll-state class, and bottom scroll action on #transcript.
// Excludes: Per-turn marker rail and keyboard turn jumping (message-navigation.ts) and turn row creation (transcript.ts).

// Keep the latest-message control aligned with scrolling and transcript layout.
export function latestMessage(
  transcript: HTMLElement,
  prompt: HTMLTextAreaElement,
  button: HTMLButtonElement,
): {
  atBottom: () => boolean;
  sync: () => void;
  observe: (body: HTMLElement) => void;
  unobserve: (body: HTMLElement) => void;
} {
  const atBottom = () => transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop <= 96;
  const sync = () => {
    transcript.classList.toggle("scrolled", transcript.scrollTop > 0);
    const hidden = !!transcript.hidden || atBottom();
    if (hidden && document.activeElement === button) {
      prompt.focus({ preventScroll: true });
    }
    button.setAttribute("aria-hidden", String(hidden));
    button.tabIndex = hidden ? -1 : 0;
  };
  transcript.onscroll = sync;
  const layout = new ResizeObserver(sync);
  layout.observe(transcript);
  button.onclick = () => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    transcript.scrollTo({ top: transcript.scrollHeight, behavior: reduce ? "instant" : "smooth" });
    prompt.focus({ preventScroll: true });
  };
  return {
    atBottom,
    sync,
    observe: body => {
      layout.observe(body);
    },
    unobserve: body => {
      layout.unobserve(body);
    },
  };
}
