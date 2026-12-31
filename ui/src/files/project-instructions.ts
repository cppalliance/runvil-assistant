// Scope: #project-instructions composer chip display and removal for one-turn AGENTS.md sharing.
// Excludes: AGENTS.md eligibility checks in #file-menu (file-options.ts) and persistent per-chat instructions (composer/chat-instructions.ts).

export function projectInstructions(canEdit: () => boolean, remove: () => void): (path: string | null) => void {
  const chip = document.getElementById("project-instructions");
  const name = chip?.querySelector("bdi");
  const button = chip?.querySelector("button");
  const prompt = document.getElementById("prompt");
  if (!chip || !name || !button || !prompt) {
    throw new Error("Missing project instructions controls");
  }

  button.onclick = () => {
    if (!canEdit()) return;
    remove();
    prompt.focus();
  };

  return path => {
    button.disabled = !canEdit();
    if (name.title === (path ?? "")) return;
    chip.hidden = path === null;
    name.title = path ?? "";
    name.textContent = path?.slice(path.lastIndexOf("/") + 1) ?? "";
  };
}
