export function activityIndicator(model: string, elapsed: () => string): {
  status: HTMLElement;
  show: (label?: string | null) => void;
  stop: () => void;
  resume: (label?: string) => void;
  finish: (label: string) => void;
} {
  const status = document.createElement("p");
  status.className = "activity";
  status.title = model;
  let visible = false;
  let thinking = false;
  let timer: number | undefined;

  // Measure from turn start, including time spent in another chat or
  // behind a hidden window. A timer is readable without announcing ticks.
  function tick() {
    const time = elapsed();
    if (time === "0s") return;
    status.role = "timer";
    status.textContent = "Working for " + time;
  }
  function refresh() {
    clearInterval(timer);
    const active = thinking && visible && !document.hidden;
    status.classList.toggle("thinking", active);
    if (!active) return;
    tick();
    timer = window.setInterval(tick, 1000);
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false;
    refresh();
  });
  observer.observe(status);
  document.addEventListener("visibilitychange", refresh);

  let stopping = false;
  // A running tool card supplies its own status.
  function show(label?: string | null) {
    const message = stopping ? "Stopping…" : label;
    thinking = message === undefined;
    status.hidden = message === null;
    status.role = "status";
    status.textContent = message === null ? "" : message ?? "Thinking";
    refresh();
  }
  function stop() {
    stopping = true;
    show();
  }
  function resume(label?: string) {
    stopping = false;
    show(label);
  }
  function finish(label: string) {
    observer.disconnect();
    document.removeEventListener("visibilitychange", refresh);
    resume(label);
  }
  show();
  return { status, show, finish, stop, resume };
}
