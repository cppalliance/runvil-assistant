// Domain tests observe notice requests; rendering and clocks have their own suite.
export function toastSpy() {
  const notice = { hidden: true, textContent: "", children: [] };
  const shown = [];
  let current;
  const toasts = { show(options) {
    const entry = { options, dismissed: false };
    shown.push(entry);
    current = entry;
    function render(next) {
      if (entry.dismissed) return;
      entry.options = next;
      if (current !== entry) return;
      notice.hidden = false;
      notice.textContent = next.message;
      notice.children = [{ textContent: next.message }, ...(next.actions ?? []).map(action => ({
        textContent: action.label, onclick: action.run,
      }))];
    }
    function dismiss() {
      entry.dismissed = true;
      if (current !== entry) return;
      notice.hidden = true;
      notice.textContent = "";
    }
    render(options);
    return { update: render, dismiss };
  } };
  return { toasts, notice, shown };
}

export function toastStack() { return globalThis.toastFixture.toasts; }
