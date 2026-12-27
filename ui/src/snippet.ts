function action(label: string, path: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  button.append(svg);
  describe(button, label);
  return button;
}

function describe(button: HTMLButtonElement, label: string) {
  button.setAttribute("aria-label", label);
  button.title = label;
}

export function snippet(value: string, language?: string | null): HTMLElement {
  const box = document.createElement("div");
  box.className = "snippet";
  const toolbar = document.createElement("div");
  toolbar.className = "snippet-bar";
  const name = document.createElement("span");
  name.textContent = language ?? "";
  const notice = document.createElement("span");
  notice.setAttribute("role", "status");
  const pre = document.createElement("pre");
  pre.tabIndex = 0;
  const code = document.createElement("code");
  code.textContent = value;
  pre.append(code);

  const wrap = action("Enable word wrap", "M3 5h14M3 10h11a3 3 0 0 1 0 6h-4m2-2-2 2 2 2M3 15h3");
  wrap.setAttribute("aria-pressed", "false");
  wrap.onclick = () => {
    const enabled = pre.classList.toggle("wrapped");
    wrap.setAttribute("aria-pressed", String(enabled));
    describe(wrap, enabled ? "Disable word wrap" : "Enable word wrap");
  };

  const copy = action("Copy code", "M6 13H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1M9 7h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z");
  let timer: number | undefined;
  async function write() {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(value);
      notice.textContent = "Copied";
    } catch {
      notice.textContent = "Copy failed";
    }
    timer = window.setTimeout(() => { notice.textContent = ""; }, 2000);
  }
  copy.onclick = () => { void write(); };
  toolbar.append(name, notice, wrap, copy);
  box.append(toolbar, pre);
  return box;
}
